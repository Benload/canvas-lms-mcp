import { McpServer, type CallToolResult, type JSONValue } from "@modelcontextprotocol/server";
import * as z from "zod/v4";

import { CanvasClient } from "./canvas-client.js";
import { loadConfig, type CanvasConfig } from "./config.js";
import type {
  CanvasAnnouncement,
  CanvasAssignment,
  CanvasCourse,
  CanvasDiscussionEntry,
  CanvasDiscussionTopic,
  CanvasDiscussionView,
  CanvasFile,
  CanvasModule,
  CanvasPage,
  CanvasUserProfile,
} from "./types.js";

const SERVER_INSTRUCTIONS =
  "Read-only Canvas LMS access. Start with canvas_list_courses to resolve course IDs. Use course IDs with assignments, announcements, discussions, files, modules, and pages. File workflow: canvas_list_files only finds file IDs and canvas_get_file only returns metadata; neither tool downloads file contents. Whenever the user asks to download, open, read, inspect, attach, save, or otherwise access a file's contents, resolve its file ID if necessary and then call canvas_download_file. Never present a Canvas metadata URL as the downloaded file or ask the user to sign in to that URL. canvas_download_file authenticates with the configured Canvas token, saves the bytes locally, and returns local_path. No tool modifies Canvas.";

const readOnlyAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const downloadAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

const canvasId = z
  .union([z.number().int().nonnegative(), z.string().trim().min(1).max(128)])
  .describe("Canvas numeric ID (a numeric string is also accepted)");

const maxItems = z.number().int().min(1).max(500).default(100).describe("Maximum number of records to return (1-500)");

function jsonValue(value: unknown): JSONValue {
  return JSON.parse(JSON.stringify(value)) as JSONValue;
}

function success(data: unknown): CallToolResult {
  const normalized = jsonValue(data);
  return {
    content: [{ type: "text", text: JSON.stringify(normalized, null, 2) }],
    structuredContent: { data: normalized },
  };
}

function errorResult(error: unknown): CallToolResult {
  const message = error instanceof Error ? error.message : String(error);
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

async function handled(operation: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return success(await operation());
  } catch (error) {
    return errorResult(error);
  }
}

function courseSummary(course: CanvasCourse): Record<string, unknown> {
  return {
    id: course.id,
    name: course.name,
    course_code: course.course_code,
    workflow_state: course.workflow_state,
    start_at: course.start_at,
    end_at: course.end_at,
    time_zone: course.time_zone,
    enrollment_term_id: course.enrollment_term_id,
    enrollments: course.enrollments,
    html_url: course.html_url,
  };
}

function assignmentSummary(assignment: CanvasAssignment): Record<string, unknown> {
  return {
    id: assignment.id,
    course_id: assignment.course_id,
    name: assignment.name,
    due_at: assignment.due_at,
    unlock_at: assignment.unlock_at,
    lock_at: assignment.lock_at,
    points_possible: assignment.points_possible,
    submission_types: assignment.submission_types,
    published: assignment.published,
    html_url: assignment.html_url,
    locked_for_user: assignment.locked_for_user,
    submission: assignment.submission,
  };
}

function fileSummary(file: CanvasFile): Record<string, unknown> {
  return {
    id: file.id,
    folder_id: file.folder_id,
    display_name: file.display_name,
    filename: file.filename,
    content_type: file["content-type"] ?? file.content_type,
    size: file.size,
    created_at: file.created_at,
    updated_at: file.updated_at,
    locked: file.locked,
    hidden: file.hidden,
    hidden_for_user: file.hidden_for_user,
  };
}

function fileMetadata(file: CanvasFile): Record<string, unknown> {
  return {
    ...fileSummary(file),
    retrieval_status: "metadata_only",
    contents_downloaded: false,
    next_tool_for_contents: "canvas_download_file",
    guidance:
      "This result does not contain the file contents. Call canvas_download_file with this file ID to download, open, read, inspect, attach, or save the file without requiring a browser login.",
  };
}

function discussionTopicSummary(topic: CanvasDiscussionTopic): Record<string, unknown> {
  return {
    id: topic.id,
    title: topic.title,
    html_url: topic.html_url,
    posted_at: topic.posted_at,
    last_reply_at: topic.last_reply_at,
    discussion_type: topic.discussion_type,
    discussion_subentry_count: topic.discussion_subentry_count,
    read_state: topic.read_state,
    unread_count: topic.unread_count,
    require_initial_post: topic.require_initial_post,
    user_can_see_posts: topic.user_can_see_posts,
    locked: topic.locked,
    locked_for_user: topic.locked_for_user,
    lock_explanation: topic.lock_explanation,
    assignment_id: topic.assignment_id,
    assignment: topic.assignment,
    group_topic_children: topic.group_topic_children,
  };
}

function limitDiscussionView(view: CanvasDiscussionView, maxEntries: number): Record<string, unknown> {
  let remaining = maxEntries;
  let totalEntries = 0;

  const countEntries = (entries: CanvasDiscussionEntry[] | undefined): void => {
    for (const entry of entries ?? []) {
      totalEntries += 1;
      countEntries(entry.replies);
    }
  };

  const takeEntries = (entries: CanvasDiscussionEntry[] | undefined): CanvasDiscussionEntry[] => {
    const selected: CanvasDiscussionEntry[] = [];
    for (const entry of entries ?? []) {
      if (remaining <= 0) break;
      remaining -= 1;
      const replies = takeEntries(entry.replies);
      selected.push({ ...entry, ...(entry.replies ? { replies } : {}) });
    }
    return selected;
  };

  countEntries(view.view);
  const limitedView = takeEntries(view.view);
  const limitedNewEntries = (view.new_entries ?? []).slice(0, remaining);
  const returnedEntries = maxEntries - remaining + limitedNewEntries.length;

  return {
    ...view,
    view: limitedView,
    new_entries: limitedNewEntries,
    total_thread_entries: totalEntries,
    returned_entries: returnedEntries,
    truncated: totalEntries + (view.new_entries?.length ?? 0) > returnedEntries,
  };
}

export function createCanvasMcpServer(config: CanvasConfig = loadConfig()): McpServer {
  const client = new CanvasClient(config);
  const server = new McpServer(
    { name: "canvas-lms", version: "0.2.0" },
    { instructions: SERVER_INSTRUCTIONS },
  );

  server.registerTool(
    "canvas_get_user_profile",
    {
      title: "Get Canvas user profile",
      description: "Verify the Canvas connection and return the current user's profile.",
      annotations: readOnlyAnnotations,
    },
    async () => handled(() => client.get<CanvasUserProfile>("/users/self/profile")),
  );

  server.registerTool(
    "canvas_list_courses",
    {
      title: "List Canvas courses",
      description: "List active Canvas courses for the current user. Use this first to find course IDs.",
      inputSchema: z.object({
        enrollment_type: z.enum(["teacher", "student", "ta", "observer", "designer"]).optional(),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ enrollment_type, max_items }) =>
      handled(async () => {
        const courses = await client.getPaginated<CanvasCourse>(
          "/courses",
          {
            enrollment_type,
            "include[]": ["term", "total_scores"],
          },
          { maxItems: max_items },
        );
        return { count: courses.length, courses: courses.map(courseSummary) };
      }),
  );

  server.registerTool(
    "canvas_get_course",
    {
      title: "Get Canvas course",
      description: "Get detailed information for one Canvas course, optionally including the syllabus.",
      inputSchema: z.object({
        course_id: canvasId,
        include_syllabus: z.boolean().default(true),
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, include_syllabus }) =>
      handled(() =>
        client.get<CanvasCourse>(`/courses/${encodeURIComponent(String(course_id))}`, {
          "include[]": include_syllabus ? ["syllabus_body", "term", "teachers"] : ["term", "teachers"],
        }),
      ),
  );

  server.registerTool(
    "canvas_list_assignments",
    {
      title: "List Canvas assignments",
      description: "List assignments for a course, with optional search, bucket, ordering, and current-user submission data.",
      inputSchema: z.object({
        course_id: canvasId,
        search_term: z.string().trim().max(200).optional(),
        bucket: z.enum(["past", "overdue", "undated", "ungraded", "unsubmitted", "upcoming", "future"]).optional(),
        order_by: z.enum(["position", "name", "due_at"]).optional(),
        include_submission: z.boolean().default(true),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, search_term, bucket, order_by, include_submission, max_items }) =>
      handled(async () => {
        const assignments = await client.getPaginated<CanvasAssignment>(
          `/courses/${encodeURIComponent(String(course_id))}/assignments`,
          {
            search_term,
            bucket,
            order_by,
            "include[]": include_submission ? ["submission"] : undefined,
          },
          { maxItems: max_items },
        );
        return { count: assignments.length, assignments: assignments.map(assignmentSummary) };
      }),
  );

  server.registerTool(
    "canvas_get_assignment",
    {
      title: "Get Canvas assignment",
      description: "Get one assignment including its full description and the current user's submission when available.",
      inputSchema: z.object({ course_id: canvasId, assignment_id: canvasId }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, assignment_id }) =>
      handled(() =>
        client.get<CanvasAssignment>(
          `/courses/${encodeURIComponent(String(course_id))}/assignments/${encodeURIComponent(String(assignment_id))}`,
          { "include[]": ["submission"] },
        ),
      ),
  );

  server.registerTool(
    "canvas_list_announcements",
    {
      title: "List Canvas announcements",
      description:
        "List announcements for one or more courses. If course_ids is omitted, uses all active courses visible to the current user.",
      inputSchema: z.object({
        course_ids: z.array(canvasId).min(1).max(100).optional(),
        start_date: z.string().trim().max(64).optional().describe("YYYY-MM-DD or ISO 8601"),
        end_date: z.string().trim().max(64).optional().describe("YYYY-MM-DD or ISO 8601"),
        active_only: z.boolean().optional(),
        latest_only: z.boolean().default(false),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_ids, start_date, end_date, active_only, latest_only, max_items }) =>
      handled(async () => {
        let resolvedCourseIds = course_ids?.map(String);
        if (!resolvedCourseIds) {
          const courses = await client.getPaginated<CanvasCourse>("/courses", {}, { maxItems: 100 });
          resolvedCourseIds = courses.map((course) => String(course.id));
        }

        if (resolvedCourseIds.length === 0) return { count: 0, announcements: [] };
        const announcements = await client.getPaginated<CanvasAnnouncement>(
          "/announcements",
          {
            "context_codes[]": resolvedCourseIds.map((id) => `course_${id}`),
            start_date,
            end_date,
            active_only,
            latest_only,
          },
          { maxItems: max_items },
        );
        return { count: announcements.length, announcements };
      }),
  );

  server.registerTool(
    "canvas_list_discussion_topics",
    {
      title: "List Canvas discussion topics",
      description:
        "List discussion/forum topics in a course. Excludes announcements and supports title, state, unread, and ordering filters.",
      inputSchema: z.object({
        course_id: canvasId,
        search_term: z.string().trim().max(200).optional(),
        scope: z.enum(["locked", "unlocked", "pinned", "unpinned"]).optional(),
        filter_by: z.enum(["all", "unread"]).default("all"),
        order_by: z.enum(["position", "recent_activity", "title"]).default("position"),
        exclude_module_locked_topics: z.boolean().default(false),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, search_term, scope, filter_by, order_by, exclude_module_locked_topics, max_items }) =>
      handled(async () => {
        const topics = await client.getPaginated<CanvasDiscussionTopic>(
          `/courses/${encodeURIComponent(String(course_id))}/discussion_topics`,
          {
            search_term,
            scope,
            filter_by,
            order_by,
            exclude_context_module_locked_topics: exclude_module_locked_topics ? true : undefined,
            "include[]": ["all_dates"],
          },
          { maxItems: max_items },
        );
        return { count: topics.length, topics: topics.map(discussionTopicSummary) };
      }),
  );

  server.registerTool(
    "canvas_get_discussion_topic",
    {
      title: "Get Canvas discussion topic",
      description: "Read one discussion topic's prompt, settings, availability, assignment link, and reply counts.",
      inputSchema: z.object({ course_id: canvasId, topic_id: canvasId }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, topic_id }) =>
      handled(() =>
        client.get<CanvasDiscussionTopic>(
          `/courses/${encodeURIComponent(String(course_id))}/discussion_topics/${encodeURIComponent(String(topic_id))}`,
          { "include[]": ["all_dates"] },
        ),
      ),
  );

  server.registerTool(
    "canvas_get_discussion_view",
    {
      title: "Get complete Canvas discussion thread",
      description:
        "Read a threaded discussion view with authors and nested replies. Canvas may deny posts until the user has made an initial post; this tool never bypasses that rule.",
      inputSchema: z.object({
        course_id: canvasId,
        topic_id: canvasId,
        include_new_entries: z.boolean().default(true),
        max_entries: z.number().int().min(1).max(500).default(200),
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, topic_id, include_new_entries, max_entries }) =>
      handled(async () => {
        const view = await client.get<CanvasDiscussionView>(
          `/courses/${encodeURIComponent(String(course_id))}/discussion_topics/${encodeURIComponent(String(topic_id))}/view`,
          { include_new_entries: include_new_entries ? 1 : undefined },
        );
        return limitDiscussionView(view, max_entries);
      }),
  );

  server.registerTool(
    "canvas_list_discussion_entries",
    {
      title: "List Canvas discussion entries",
      description:
        "List top-level posts in a discussion. Each post includes up to 10 recent replies and indicates whether more replies exist.",
      inputSchema: z.object({
        course_id: canvasId,
        topic_id: canvasId,
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, topic_id, max_items }) =>
      handled(async () => {
        const entries = await client.getPaginated<CanvasDiscussionEntry>(
          `/courses/${encodeURIComponent(String(course_id))}/discussion_topics/${encodeURIComponent(String(topic_id))}/entries`,
          {},
          { maxItems: max_items },
        );
        return { count: entries.length, entries };
      }),
  );

  server.registerTool(
    "canvas_list_discussion_replies",
    {
      title: "List Canvas discussion replies",
      description: "List every reply to a top-level discussion entry, newest first.",
      inputSchema: z.object({
        course_id: canvasId,
        topic_id: canvasId,
        entry_id: canvasId,
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, topic_id, entry_id, max_items }) =>
      handled(async () => {
        const replies = await client.getPaginated<CanvasDiscussionEntry>(
          `/courses/${encodeURIComponent(String(course_id))}/discussion_topics/${encodeURIComponent(String(topic_id))}/entries/${encodeURIComponent(String(entry_id))}/replies`,
          {},
          { maxItems: max_items },
        );
        return { count: replies.length, replies };
      }),
  );

  server.registerTool(
    "canvas_list_files",
    {
      title: "List Canvas course files",
      description:
        "Find Canvas course files and their IDs. This tool returns metadata only and DOES NOT download file contents. If the user wants to download, open, read, inspect, attach, or save a file, use its ID with canvas_download_file; do not give the user a Canvas URL or ask them to sign in.",
      inputSchema: z.object({
        course_id: canvasId,
        search_term: z.string().trim().max(200).optional(),
        content_types: z.array(z.string().trim().min(1).max(100)).max(20).optional(),
        sort: z.enum(["name", "size", "created_at", "updated_at", "content_type"]).default("name"),
        order: z.enum(["asc", "desc"]).default("asc"),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, search_term, content_types, sort, order, max_items }) =>
      handled(async () => {
        const files = await client.getPaginated<CanvasFile>(
          `/courses/${encodeURIComponent(String(course_id))}/files`,
          {
            search_term,
            "content_types[]": content_types,
            sort,
            order,
          },
          { maxItems: max_items },
        );
        return { count: files.length, files: files.map(fileSummary) };
      }),
  );

  server.registerTool(
    "canvas_get_file",
    {
      title: "Inspect Canvas file metadata (no download)",
      description:
        "Return metadata for one Canvas file. This tool DOES NOT download the file and must not be used to satisfy a request for its contents. For download, open, read, inspect, attachment, or local access, immediately call canvas_download_file with the same file_id. Do not present or open a Canvas metadata URL and do not ask the user to log in.",
      inputSchema: z.object({ file_id: canvasId }),
      annotations: readOnlyAnnotations,
    },
    async ({ file_id }) => handled(async () => fileMetadata(await client.getFile(file_id))),
  );

  server.registerTool(
    "canvas_download_file",
    {
      title: "Download Canvas file contents locally",
      description:
        "The ONLY file tool that retrieves file contents. Use this whenever the user asks to download, open, read, inspect, attach, save, or otherwise access a Canvas file. It authenticates server-side with the configured token, writes a local copy without changing Canvas, and returns local_path. Use local_path as the completed result; never substitute the protected Canvas URL or ask the user to log in.",
      inputSchema: z.object({ file_id: canvasId }),
      annotations: downloadAnnotations,
    },
    async ({ file_id }) =>
      handled(async () => {
        const downloaded = await client.downloadFile(file_id);
        return {
          status: "downloaded",
          contents_downloaded: true,
          local_path: downloaded.path,
          bytes: downloaded.bytes,
          content_type: downloaded.contentType,
          file: fileSummary(downloaded.file),
          guidance:
            "The file contents are available at local_path. Use or present that local file; no Canvas browser login is required.",
        };
      }),
  );

  server.registerTool(
    "canvas_list_modules",
    {
      title: "List Canvas modules",
      description: "List course modules and optionally include their items and content details.",
      inputSchema: z.object({
        course_id: canvasId,
        include_items: z.boolean().default(true),
        include_content_details: z.boolean().default(true),
        search_term: z.string().trim().max(200).optional(),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, include_items, include_content_details, search_term, max_items }) =>
      handled(async () => {
        const includes: string[] = [];
        if (include_items) includes.push("items");
        if (include_items && include_content_details) includes.push("content_details");
        const modules = await client.getPaginated<CanvasModule>(
          `/courses/${encodeURIComponent(String(course_id))}/modules`,
          { "include[]": includes, search_term },
          { maxItems: max_items },
        );
        return { count: modules.length, modules };
      }),
  );

  server.registerTool(
    "canvas_list_module_items",
    {
      title: "List Canvas module items",
      description: "List every item in one Canvas course module, including content details.",
      inputSchema: z.object({
        course_id: canvasId,
        module_id: canvasId,
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, module_id, max_items }) =>
      handled(async () => {
        const items = await client.getPaginated<Record<string, unknown>>(
          `/courses/${encodeURIComponent(String(course_id))}/modules/${encodeURIComponent(String(module_id))}/items`,
          { "include[]": ["content_details"] },
          { maxItems: max_items },
        );
        return { count: items.length, items };
      }),
  );

  server.registerTool(
    "canvas_list_pages",
    {
      title: "List Canvas course pages",
      description: "List wiki/content pages in a Canvas course. Use canvas_get_page to read a page body.",
      inputSchema: z.object({
        course_id: canvasId,
        search_term: z.string().trim().max(200).optional(),
        order: z.enum(["title", "created_at", "updated_at"]).default("title"),
        direction: z.enum(["asc", "desc"]).default("asc"),
        max_items: maxItems,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, search_term, order, direction, max_items }) =>
      handled(async () => {
        const pages = await client.getPaginated<CanvasPage>(
          `/courses/${encodeURIComponent(String(course_id))}/pages`,
          { search_term, sort: order, order: direction },
          { maxItems: max_items },
        );
        return { count: pages.length, pages };
      }),
  );

  server.registerTool(
    "canvas_get_page",
    {
      title: "Get Canvas course page",
      description: "Read the full body of one Canvas course page by page URL slug or page ID.",
      inputSchema: z.object({
        course_id: canvasId,
        page_id_or_url: z.union([z.number().int().nonnegative(), z.string().trim().min(1).max(500)]),
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ course_id, page_id_or_url }) =>
      handled(() =>
        client.get<CanvasPage>(
          `/courses/${encodeURIComponent(String(course_id))}/pages/${encodeURIComponent(String(page_id_or_url))}`,
        ),
      ),
  );

  return server;
}

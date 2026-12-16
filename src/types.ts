export type CanvasId = string | number;

export interface CanvasUserProfile {
  id: number;
  name: string;
  short_name?: string;
  sortable_name?: string;
  login_id?: string;
  avatar_url?: string;
  primary_email?: string;
  locale?: string;
  time_zone?: string;
}

export interface CanvasCourse {
  id: number;
  name?: string;
  course_code?: string;
  workflow_state?: string;
  account_id?: number;
  start_at?: string | null;
  end_at?: string | null;
  enrollments?: Array<Record<string, unknown>>;
  enrollment_term_id?: number;
  is_public?: boolean;
  syllabus_body?: string | null;
  time_zone?: string;
  uuid?: string;
  [key: string]: unknown;
}

export interface CanvasAssignment {
  id: number;
  course_id?: number;
  name: string;
  description?: string | null;
  html_url?: string;
  due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  points_possible?: number | null;
  submission_types?: string[];
  published?: boolean;
  submission?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface CanvasAnnouncement {
  id: number;
  title: string;
  message?: string;
  html_url?: string;
  posted_at?: string;
  context_code?: string;
  author?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface CanvasDiscussionTopic {
  id: number;
  title: string;
  message?: string;
  html_url?: string;
  posted_at?: string | null;
  last_reply_at?: string | null;
  discussion_type?: "side_comment" | "threaded" | "not_threaded";
  discussion_subentry_count?: number;
  read_state?: "read" | "unread";
  unread_count?: number;
  require_initial_post?: boolean;
  user_can_see_posts?: boolean;
  locked?: boolean;
  locked_for_user?: boolean;
  lock_explanation?: string;
  assignment_id?: number;
  assignment?: Record<string, unknown>;
  permissions?: Record<string, boolean>;
  group_topic_children?: Array<Record<string, unknown>>;
  [key: string]: unknown;
}

export interface CanvasDiscussionEntry {
  id: number;
  user_id?: number | null;
  user_name?: string | null;
  parent_id?: number | null;
  message?: string;
  read_state?: "read" | "unread";
  forced_read_state?: boolean;
  created_at?: string;
  updated_at?: string;
  deleted?: boolean;
  attachment?: Record<string, unknown>;
  recent_replies?: CanvasDiscussionEntry[];
  replies?: CanvasDiscussionEntry[];
  has_more_replies?: boolean;
  [key: string]: unknown;
}

export interface CanvasDiscussionView {
  participants?: Array<Record<string, unknown>>;
  unread_entries?: number[];
  entry_ratings?: Record<string, number>;
  forced_entries?: number[];
  view?: CanvasDiscussionEntry[];
  new_entries?: CanvasDiscussionEntry[];
  [key: string]: unknown;
}

export interface CanvasFile {
  id: number;
  folder_id?: number;
  display_name?: string;
  filename?: string;
  "content-type"?: string;
  content_type?: string;
  url?: string;
  size?: number;
  created_at?: string;
  updated_at?: string;
  locked?: boolean;
  hidden?: boolean;
  hidden_for_user?: boolean;
  [key: string]: unknown;
}

export interface CanvasModule {
  id: number;
  name: string;
  position?: number;
  unlock_at?: string | null;
  require_sequential_progress?: boolean;
  prerequisite_module_ids?: number[];
  items_count?: number;
  items_url?: string;
  items?: Array<Record<string, unknown>>;
  state?: string;
  [key: string]: unknown;
}

export interface CanvasPage {
  page_id?: number;
  url: string;
  title: string;
  body?: string;
  html_url?: string;
  published?: boolean;
  front_page?: boolean;
  updated_at?: string;
  [key: string]: unknown;
}

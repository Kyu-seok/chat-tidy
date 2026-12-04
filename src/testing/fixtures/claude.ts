/**
 * Recorded, anonymised claude.ai responses. Field names and types come from
 * live captures listed in the research notes (UNSAY, chat-cleaner, 2026-10/11);
 * every value is synthetic. Fakes build responses from these templates, so a
 * test fails when the Adapter relies on a field the real Platform doesn't send.
 */

/** `GET /api/organizations` (bare array). */
export const organizationTemplate = {
  id: 1,
  uuid: '4f000000-0000-4000-8000-000000000001',
  name: "someone@example.com's Organization",
  settings: { claude_ai_chat_sharing_enabled: true },
  capabilities: ['claude_max', 'chat'],
  parent_organization_uuid: null,
  rate_limit_tier: 'default_claude_max_20x',
  billing_type: 'stripe_subscription',
  created_at: '2025-09-09T12:00:00Z',
  updated_at: '2026-10-11T12:00:00Z',
  active_flags: [],
};

/** An API-only org: no `chat` capability, so it holds no claude.ai Chats. */
export const apiOnlyOrganizationTemplate = {
  id: 2,
  uuid: '4f000000-0000-4000-8000-000000000002',
  name: 'Example API org',
  settings: {},
  capabilities: ['api'],
  parent_organization_uuid: null,
  rate_limit_tier: 'default_api',
  billing_type: 'prepaid',
  created_at: '2025-09-09T12:00:00Z',
  updated_at: '2026-10-11T12:00:00Z',
  active_flags: [],
};

/** One item of `GET /api/organizations/{org}/chat_conversations_v2` `data`. */
export const conversationTemplate = {
  uuid: '00000000-0000-4000-8000-000000000007',
  name: 'Chat 7',
  summary: '',
  model: 'claude-opus-5-5',
  created_at: '2026-10-06T12:00:00.000000Z',
  updated_at: '2026-10-07T12:00:00.000000Z',
  settings: { enabled_web_search: true },
  is_starred: false,
  is_archived: false,
  is_temporary: false,
  is_multiplayer: false,
  platform: 'CLAUDE_AI',
  current_leaf_message_uuid: '00000000-0000-4000-8000-000000100007',
  project_uuid: null as string | null,
  project: null as { uuid: string; name: string } | null,
  workspace_upgraded: false,
  last_read_at: '2026-10-07T12:00:00.000000Z',
  last_settled_at: '2026-10-07T12:00:00.000000Z',
  has_assistant_outputs: true,
  latest_assistant_output_at: '2026-10-07T12:00:00.000000Z',
  latest_assistant_output_count: 1,
  latest_assistant_output_kind: 'text',
  workspace_session_id: 'ws-synthetic',
};

/** Fields that appear only on some Chats (absent when empty). */
export const optionalConversationFields = [
  'last_read_at',
  'has_assistant_outputs',
  'latest_assistant_output_at',
  'latest_assistant_output_count',
  'latest_assistant_output_kind',
  'workspace_session_id',
  'current_leaf_message_uuid',
] as const;

export function errorBody(type: string, message: string, errorCode?: string) {
  return {
    type: 'error',
    error: {
      type,
      message,
      ...(errorCode ? { details: { error_visibility: 'user_facing', error_code: errorCode } } : {}),
    },
    request_id: 'req_synthetic',
  };
}

export const notFoundBody = errorBody('not_found_error', 'Not found', 'not_found');
export const sessionInvalidBody = errorBody('permission_error', 'Invalid authorization', 'account_session_invalid');

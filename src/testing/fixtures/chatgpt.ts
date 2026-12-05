/**
 * Recorded, anonymised chatgpt.com responses. Field names and types come from
 * the live captures listed in the research notes (chat-cleaner 2026-11,
 * export-chatgpt project research, chatgpt-exporter types); every value is
 * synthetic. Fakes build responses from these templates, so a test fails when
 * the Adapter relies on a field the real Platform doesn't send.
 */

/** `GET /api/auth/session` when logged in. */
export const sessionTemplate = {
  WARNING_BANNER: 'synthetic banner',
  user: {
    id: 'user-XXXXXXXX',
    name: 'Synthetic User',
    email: 'someone@example.invalid',
    image: 'https://example.invalid/a.png',
    picture: 'https://example.invalid/a.png',
    idp: 'auth0',
    iat: 1700000000,
    mfa: false,
    groups: [],
    intercom_hash: 'x',
    amr: ['pwd'],
  },
  expires: '2027-01-01T00:00:00.000Z',
  account: {
    id: 'acct-synthetic',
    planType: 'plus',
    structure: 'personal',
    isDelinquent: false,
    residencyRegion: 'no_constraint',
    computeResidency: 'no_constraint',
    createdTime: 1700000000,
  },
  accessToken: 'eyJ.synthetic',
  authProvider: 'openai',
  sessionToken: 'sess-synthetic',
};

/** One `accounts` entry of `GET /backend-api/accounts/check/v4-2023-04-27`. */
export const accountEntryTemplate = {
  account: {
    account_id: '8d000000-0000-4000-8000-0000000000aa',
    account_user_id: 'user-X__8d000000',
    account_user_role: 'account-owner',
    name: 'Acme Team' as string | null,
    structure: 'workspace',
    plan_type: 'team',
    is_deactivated: false,
    organization_id: 'org-X',
    profile_picture_id: null,
    profile_picture_url: null,
    processor: {},
    is_most_recent_expired_subscription_gratis: false,
    has_previously_paid_subscription: true,
    promo_data: {},
  },
  features: ['synthetic_feature'],
  entitlement: {
    subscription_id: 'x',
    has_active_subscription: true,
    subscription_plan: 'chatgptteamplan',
    expires_at: '2027-01-01T00:00:00+00:00',
    billing_period: 'monthly',
  },
  last_active_subscription: null,
  is_eligible_for_yearly_plus_subscription: false,
};

/** One item of `GET /backend-api/conversations` `items`. */
export const conversationTemplate = {
  id: '68811872-cde4-8003-a4cc-513116c072b0',
  title: 'Synthetic title',
  create_time: '2026-10-25T10:00:00.000000Z',
  update_time: '2026-11-20T08:30:00.000000Z',
  latest_assistant_turn_created_at: null,
  pinned_time: null as string | null,
  mapping: null,
  current_node: null,
  conversation_template_id: null as string | null,
  gizmo_id: null as string | null,
  is_archived: false,
  is_starred: null,
  is_temporary_chat: false,
  is_do_not_remember: false,
  memory_scope: 'global_enabled',
  context_scopes: null,
  context_scopes_v2: null,
  workspace_id: null as string | null,
  async_status: null,
  safe_urls: [],
  blocked_urls: [],
  conversation_origin: null,
  trial_conversation_type: null,
  snippet: null,
  summary_metadata: null,
  sugar_item_id: null,
  sugar_item_visible: false,
};

/** One item of `GET /backend-api/gizmos/snorlax/sidebar` `items`. */
export const sidebarItemTemplate = {
  gizmo: {
    gizmo: {
      id: 'g-p-0123456789abcdef0123456789abcdef',
      organization_id: 'org-X',
      display: { name: 'My project', description: '' },
      workspace_id: '8d000000-0000-4000-8000-0000000000aa',
      created_at: '2025-11-21T16:20:54.917441+00:00',
      updated_at: '2025-11-21T16:20:55.832364+00:00',
      instructions: 'synthetic',
      gizmo_type: 'snorlax',
      num_interactions: 26,
    },
    files: [],
    conversations: { items: [], cursor: null },
  },
};

/** One item of `GET /backend-api/gizmos/{g-p-id}/conversations` `items`. */
export const projectConversationTemplate = {
  id: '68811872-cde4-8003-a4cc-513116c072b0',
  title: 'Synthetic',
  create_time: '2025-07-23T17:14:27.231284Z',
  update_time: '2025-08-17T20:49:57.087149Z',
  gizmo_id: 'g-p-0123456789abcdef0123456789abcdef',
  conversation_template_id: 'g-p-0123456789abcdef0123456789abcdef',
  workspace_id: '8d000000-0000-4000-8000-0000000000aa',
  is_archived: false,
  snippet: 'synthetic',
  owner: { user_id: 'user-X__8d000000', user_email: 'x@example.invalid', name: 'X' },
};

/** One item of `GET /backend-api/shared_conversations` `items`. */
export const sharedConversationTemplate = {
  id: '6a000000-0000-4000-8000-0000000000ff',
  conversation_id: '68811872-cde4-8003-a4cc-513116c072b0',
  title: 'Synthetic',
  create_time: '2026-10-25T10:00:00.000000Z',
  update_time: '2026-10-25T10:00:00.000000Z',
  conversation_origin: 'share',
  shared_by: null,
  first_opened_at: null,
  last_opened_at: null,
  is_archived: null,
  is_starred: null,
  pinned_time: null,
  gizmo_id: null,
};

export const conversationNotFoundBody = (id: string) => ({
  detail: { message: 'Conversation not found', code: 'conversation_not_found', can_retry: false, conversation_id: id },
});

/** Deleting an already deleted Chat answers 404 with this: shape and code as seen live on 2026-12-05; the message is translated from the Korean locale. */
export const conversationDeletedBody = {
  detail: { message: 'Conversation deleted. Start a new chat.', code: 'conversation_deleted', can_retry: false },
};

export const unauthorizedBody = { detail: 'Unauthorized' };

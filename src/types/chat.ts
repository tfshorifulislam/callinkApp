export type PublicUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  bio: string;
  /** Effective Verified Profile status (paid subscription active). */
  isVerified?: boolean;
  verifiedUntil?: string | null;
  online: boolean;
  lastSeen: string | null;
  /** Profile owner's accepted-Mutual total. Present on profile
   * responses (`GET /users/me`, `GET /users/:username`); absent on
   * search/contacts/list payloads. Always belongs to this user,
   * never to the viewer. */
  mutualCount?: number;
  isBlocked?: boolean;
  blockedByMe?: boolean;
};

export type UserPrivacySettings = {
  showLastSeen: boolean;
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
  soundsEnabled: boolean;
  desktopNotifications: boolean;
  previewText: boolean;
};

export type PostEditQuota = {
  limit: number;
  used: number;
  remaining: number;
};

export type UserProfile = PublicUser & {
  email: string;
  createdAt: string;
  settings?: UserPrivacySettings;
  postEditQuota?: PostEditQuota;
};

export type ConversationRole = 'admin' | 'member';

export type ConversationParticipant = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  role: ConversationRole;
  online: boolean;
  lastSeen: string | null;
  joinedAt: string;
  lastReadAt: string | null;
};

export type ChatParticipant = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  online: boolean;
  lastSeen: string | null;
};

export type MessageRequestStatus = 'pending' | 'accepted' | 'rejected';
export type RelationshipStatus = 'pending' | 'accepted' | 'blocked';

export type Chat = {
  id: string;
  type: 'private' | 'group';
  name: string;
  username: string;
  avatar: string | null;
  description: string;
  createdBy: string | null;
  memberCount: number;
  currentUserRole: ConversationRole | null;
  relationshipStatus?: RelationshipStatus;
  blockedBy?: string | null;
  requestStatus?: MessageRequestStatus;
  requestInitiatorId?: string | null;
  requestMessageCount?: number;
  requestCharCount?: number;
  lastMessage: string;
  lastMessageAt: string | null;
  unreadCount: number;
  online: boolean;
  pinned: boolean;
  muted?: boolean;
  archived?: boolean;
  disappearingTtlSeconds?: number | null;
  participant: ChatParticipant | null;
  createdAt: string;
  updatedAt: string;
};

export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read';
export type MessageContentType = 'text' | 'image' | 'file' | 'voice' | 'system';

export type MessageReplyPreview = {
  id: string;
  senderId: string;
  senderName: string | null;
  messageType: MessageContentType;
  content: string;
  isEncrypted?: boolean;
  attachment?: {
    id: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
  } | null;
  voice?: {
    id: string;
    durationMs: number;
    mimeType: string;
  } | null;
  deletedAt: string | null;
  isUnavailable?: boolean;
};

export type MessageReactionSummary = {
  emoji: string;
  count: number;
  userIds: string[];
  reactedByMe: boolean;
};

export type SharedStatusMetadata = {
  statusId: string;
  authorId: string;
  authorName: string;
  authorUsername: string;
};

export type EncryptedEnvelope = {
  recipientUserId: string;
  recipientDeviceId: number;
  type: number;
  body: string;
};

export type Message = {
  id: string;
  clientKey?: string;
  /** Backend idempotency key echoed on responses (when the sender provided one). */
  clientMessageId?: string | null;
  /** Conversation TTL snapshot taken at send time (null = never expires). */
  disappearingTtlSeconds?: number | null;
  /** Server timestamp of the first recipient read, when known. */
  firstReadAt?: string | null;
  /** Server timestamp when all eligible recipients had read, when known. */
  readCompletedAt?: string | null;
  /** Backend-set expiry instant (only after all required recipients read). */
  expiresAt?: string | null;
  conversationId: string;
  senderId: string;
  replyToId: string | null;
  replyTo?: MessageReplyPreview | null;
  content: string;
  messageType: MessageContentType;
  isEncrypted?: boolean;
  encryptionVersion?: number | null;
  senderDeviceId?: number | null;
  encryptedEnvelopes?: EncryptedEnvelope[] | null;
  decryptionError?: string | null;
  isKeyDistribution?: boolean;
  e2eeMedia?: {
    keyBase64: string;
    ivBase64: string;
    sha256Base64: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
  } | null;
  reactions?: MessageReactionSummary[];
  isPinned?: boolean;
  isStarred?: boolean;
  isForwarded?: boolean;
  sharedStatus?: SharedStatusMetadata | null;
  attachment?: {
    id: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
    url: string;
  } | null;
  voice?: {
    id: string;
    mimeType: string;
    durationMs: number;
    byteSize: number;
    url: string;
  } | null;
  status: MessageStatus;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type PaginationMeta = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type SendMessageInput = {
  content: string;
  messageType?: MessageContentType;
  replyToId?: string;
  isEncrypted?: boolean;
  encryptionVersion?: number;
  senderDeviceId?: number;
  encryptedEnvelopes?: EncryptedEnvelope[];
  attachmentToken?: string;
  /** Client-generated UUID; retries with the same id are deduplicated server-side. */
  clientMessageId?: string;
};

export type StatusType = 'text' | 'image' | 'video' | 'audio';

export type StatusAuthor = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isVerified?: boolean;
  verifiedUntil?: string | null;
};

export type MusicTrack = {
  id: string;
  title: string;
  artist: string;
  language: string;
  genre: string;
  mood: string;
  durationSeconds: number;
  audioUrl: string;
  coverImageUrl: string | null;
  licenseType: string;
  source: string;
  isTrending: boolean;
  playCount: number;
};

export type StatusMusicSelection = {
  trackId: string;
  startSeconds: number;
  endSeconds: number;
  track: MusicTrack;
};

export type FeedSource = 'mutual' | 'public' | 'recommended' | 'sponsored';

export type StatusItem = {
  id: string;
  userId: string;
  type: StatusType;
  textContent: string | null;
  backgroundColor: string | null;
  imageUrl: string | null;
  videoUrl?: string | null;
  audioUrl?: string | null;
  audioMimeType?: string | null;
  audioByteSize?: number | null;
  audioDurationSeconds?: number | null;
  audioWaveform?: number[] | null;
  visibility: 'public';
  expiresAt: string;
  createdAt: string;
  reactionCount?: number;
  /** Active comment count (top-level + replies) from the durable post counter. */
  commentCount?: number;
  /** Unique post view count returned by feed and profile APIs. */
  viewCount?: number;
  reactedByMe?: boolean;
  music?: StatusMusicSelection | null;
  author: StatusAuthor;
  /** Personalized-feed provenance; absent on non-feed status responses. */
  feedSource?: FeedSource;
  /** Optional backend-provided explanation for recommended posts. */
  recommendationReason?: string | null;
  /** Delivering campaign id; present only on sponsored feed items. */
  sponsoredCampaignId?: string | null;
};

export type PaginatedStatuses<T = StatusItem> = {
  items: T[];
  pagination: PaginationMeta;
};

export type SparkItem = StatusItem & {
  type: 'image' | 'audio';
  caption: string | null;
  contributionCount: number;
  contributedByMe: boolean;
  sourceStatusId?: string | null;
};

export type SparkContribution = {
  id: string;
  sparkId: string;
  userId: string;
  type: 'image' | 'audio';
  imageUrl?: string | null;
  audioUrl?: string | null;
  audioMimeType?: string | null;
  audioByteSize?: number | null;
  audioDurationSeconds?: number | null;
  audioWaveform?: number[] | null;
  caption?: string | null;
  createdAt: string;
  author: StatusAuthor;
};

export type SparkCursorPage<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type SparkContributionsPage = SparkCursorPage<SparkContribution> & {
  totalContributions: number;
};

export type CallType = 'audio' | 'video';

export type CallStatus =
  | 'initiating'
  | 'ringing'
  | 'accepted'
  | 'connected'
  | 'completed'
  | 'rejected'
  | 'missed'
  | 'cancelled'
  | 'ended'
  | 'busy'
  | 'failed';

export type CallUiState =
  | 'idle'
  | 'calling'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'ended';

export type CallParticipantProfile = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

export type CallRecord = {
  id: string;
  conversationId: string;
  callerId: string;
  receiverId: string;
  callType: CallType;
  status: CallStatus;
  isGroup?: boolean;
  roomName: string | null;
  startedAt: string | null;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number | null;
  endReason: string | null;
  createdAt?: string;
  caller?: CallParticipantProfile;
  receiver?: CallParticipantProfile;
};

export type GroupCallConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type GroupCallParticipantInfo = {
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  isMuted: boolean;
  isCameraOff: boolean;
  isSpeaking?: boolean;
  connectionStatus: GroupCallConnectionStatus;
  joinedAt: string;
};

export type ActiveGroupCallSummary = {
  id: string;
  conversationId: string;
  callerId: string;
  callType: CallType;
  status: 'ringing' | 'accepted';
  startedAt: string | null;
  participantCount: number;
  participants: GroupCallParticipantInfo[];
  roomName?: string;
};

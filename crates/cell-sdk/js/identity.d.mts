/** Workspace UUIDs and timestamps are strings. File timestamps use Unix seconds. */
export type UUID = string
export type MemberRole = "editor" | "viewer"
export type Role = "owner" | MemberRole
export interface Pos<Field extends string = string> {
  page_index?: number
  page_size?: number
  order_by?: `${Field}.${"asc" | "desc"}`[]
}
export interface Paged<T> {
  items: T[]
  page_index: number
  page_size: number
  total_items: number
  total_pages: number
}
export interface Transfer {
  id: UUID
  account_id: UUID
  created_at: string
  expires_at: string
  status: "pending" | "expired"
}
export interface Workspace {
  workspace_id: UUID
  name: string
  description: string | null
  status: "pending" | "active" | "frozen"
  role: Role
  owner_account_id: UUID
  owner_joined_at: string
  joined_at: string
  created_at: string
  updated_at: string
  version: number
  transfer: Transfer | null
}
export interface Member {
  workspace_id: UUID
  account_id: UUID
  display_name?: string | null
  role: Role
  joined_at: string
}
export interface Invite {
  id: UUID
  workspace_id: UUID
  role: MemberRole
  created_at: string
  created_by: UUID
  expires_at: string
}
export interface InviteHistory extends Invite {
  status: "pending" | "used" | "expired" | "revoked"
  creator_name: string | null
  used_at: string | null
  used_by: UUID | null
  used_by_name: string | null
  revoked_at: string | null
}
export interface Preview {
  workspace_id: UUID
  workspace_name: string
  invite_id: UUID
  created_by: UUID
  role: MemberRole
  status: "active" | "used" | "expired" | "revoked"
  expires_at: string
}
export interface ErrorData {
  current_version?: string | number | null
  expected_version?: string | number | null
  operation_id?: UUID
  upload_id?: UUID
  submission_id?: string
  retry_after_secs?: number
  max_bytes?: number
  quota?: string
  max_file_bytes?: number
  max_file_count?: number
  max_file_storage_bytes?: number
  monthly_file_uploads?: number
  monthly_file_upload_bytes?: number
  limit?: number
  used?: number
  requested?: number
  phase?: string
  action?: string
  field?: string
  pointer?: string
  code?: string
  fields?: { pointer: string, code: string }[]
}
export interface CellError extends Error {
  status?: number
  code?: string
  requestId?: string
  operationId?: UUID
  uploadId?: UUID
  data?: ErrorData
  /** Safe Retry-After value in seconds or HTTP-date format. */
  retryAfter?: string
  workspaceId?: UUID
  workspaces?: Pick<Workspace, "workspace_id" | "name" | "status" | "version">[]
}

type Operation = { operation_id?: UUID }
type Receipt<T> = Promise<T & { operation_id: UUID, phase: "done" }>
/** Supply the version of the workspace the user reviewed. */
type Revision = Operation & { expected_version: number }
type Change = Pick<Workspace, "workspace_id" | "version">
type Profile = { name: string, description?: string | null }
type InviteField = "id" | "role" | "created_at" | "expires_at" | "status" | "creator_name"

export interface Workspaces {
  list(options?: Pos<"name" | "created_at" | "updated_at" | "workspace_id">): Promise<Paged<Workspace>>
  get(id: UUID): Promise<Workspace>
  create(options: Profile & Operation & { workspace_id?: UUID }): Receipt<Workspace>
  update(id: UUID, options: Profile & Revision): Receipt<Workspace>
  members(id: UUID, options?: Pos<"account_id" | "role" | "joined_at">): Promise<Paged<Member>>
  inviteHistory(id: UUID, options?: Pos<InviteField>): Promise<Paged<InviteHistory>>
  invite(id: UUID, options: Revision & { role: MemberRole, expires_in_secs?: number }): Receipt<Change & { invite: Invite, secret: string }>
  revokeInvite(id: UUID, inviteId: UUID, options: Revision): Receipt<Change & { invite_id: UUID }>
  preview(secret: string): Promise<Preview>
  accept(secret: string, options?: Operation): Receipt<{ workspace: Workspace, joined: boolean }>
  changeRole(id: UUID, accountId: UUID, role: MemberRole, options: Revision): Receipt<Change & Member>
  remove(id: UUID, accountId: UUID, options: Revision): Receipt<Change & { account_id: UUID }>
  leave(id: UUID, options: Revision): Receipt<Change & { account_id: UUID }>
  transfer(id: UUID, accountId: UUID, options: Revision): Receipt<Workspace>
  acceptTransfer(id: UUID, offerId: UUID, options: Revision): Receipt<Workspace & { offer_id: UUID }>
  cancelTransfer(id: UUID, offerId: UUID, options: Revision): Receipt<Workspace & { offer_id: UUID }>
  delete(id: UUID, options: Revision & { confirm: true }): Receipt<Change & { status: "deleted" }>
}
export interface Account {
  id: UUID
  display_name?: string
  [key: string]: unknown
}
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }
export interface BusinessResponse<T> {
  status: number
  body: T | null
  requestId?: string
  operationId?: UUID
}
export interface BusinessTarget {
  workspace?: UUID
  query?: Record<string, string | number | boolean>
}
export type BusinessRequest = BusinessTarget & (
  | { method?: "GET", data?: never }
  | { method: "POST" | "PUT" | "PATCH" | "DELETE", data?: JsonValue }
)
type UploadCondition =
  | { if_absent?: true, if_version?: never }
  | { if_absent?: never, if_version: string }
export type UploadOptions<T = Blob | ArrayBuffer> = UploadCondition & {
  file: T
  path: string
  content_type?: string
  workspace?: UUID
  upload_id?: UUID
}
export type UploadCommand =
  | ({ action: "create_upload", upload_id: UUID, path: string, size: number, content_type: string } & UploadCondition)
  | { action: "complete_upload", upload_id: UUID }
export interface UploadedFile {
  upload_id: UUID
  path: string
  size: number
  content_type: string
  version: string
  created_at: number
  updated_at: number
}
export type UploadResult = BusinessResponse<UploadedFile> & { body: UploadedFile }
export interface DownloadResult<T> {
  status: number
  body: T
  contentType: string
  requestId?: string
  /** Verified byte count when the response declared its exact length. */
  size?: number
  /** Files snapshots provide both values, including on zero-byte reads. */
  version?: UUID
  etag?: string
}
export interface UploadPolicy {
  /** Exact storage origins. Required for Mini Program uploads. */
  uploadOrigins?: readonly string[]
}
export function uploadFile(
  call: (command: UploadCommand) => Promise<BusinessResponse<unknown>>,
  options: Omit<UploadOptions, "workspace"> & UploadCondition,
  transport?: typeof fetch,
  policy?: UploadPolicy,
): Promise<UploadResult>
export interface SessionClient<Download = Blob | ArrayBuffer, Upload = ArrayBuffer> {
  workspaces: Workspaces
  auth(action: "applications"): Promise<{
    binding_id: UUID
    registration_mode: "open" | "closed" | "invite_only" | null
    items: { id: UUID, name: string, provider: string, entry: string, client_id: string | null }[]
  }>
  auth(action: "account"): Promise<{ account: Account, [key: string]: unknown }>
  auth<T = unknown>(action: "account" | "sessions" | "profile" | "workspace" | "unbind" | "revoke", data?: object): Promise<T>
  request<T = unknown>(cell: string, path: string, options?: BusinessRequest): Promise<BusinessResponse<T>>
  upload(cell: string, path: string, options: UploadOptions<Upload>): Promise<UploadResult>
  download(cell: string, path: string, options?: BusinessTarget): Promise<DownloadResult<Download>>
  logout(): Promise<unknown>
}
export interface MiniProgramClient extends SessionClient<ArrayBuffer> {
  login(options?: { invite_code?: string }): Promise<Account>
}
type WebStart = { application_id?: UUID } & (
  | { intent?: "login", invite_code?: string }
  | { intent: "bind" | "reauthenticate" }
  | { intent: "replace", replace_id: UUID }
)
export type WebClient = SessionClient<Blob, Blob | ArrayBuffer> & {
  auth(action: "start", data?: WebStart): Promise<{ authorization_url: string }>
  auth(action: "complete", data: { state: string, code: string }): Promise<{ account: Account }>
}
interface Config {
  space: string
  applicationId: UUID
  bindingId?: UUID
  api?: string
  /** Defaults to run. In a different region, supply its matching runtime origin. */
  region?: string
  runtime?: string
}
interface IdSource { randomUUID?: () => UUID }
interface MiniProgramAPI {
  login(options: { timeout: number, success: (payload: { code: string }) => void, fail: () => void }): unknown
  request(options: {
    url: string
    method: string
    header: Record<string, string>
    data: unknown
    responseType?: "arraybuffer"
    dataType?: "text"
    timeout: number
    success: (payload: { statusCode: number, data: unknown, header?: Record<string, string> }) => void
    fail: () => void
  }): unknown
}
export function miniProgram(config: Config & IdSource & UploadPolicy, wx: MiniProgramAPI): MiniProgramClient
export function webHandler(config: Config & {
  origin: string
  redirectUri: string
  additionalApplicationIds?: UUID[]
}, transport?: typeof fetch): (request: Request) => Promise<Response>
export function webClient(path: string, transport?: typeof fetch, policy?: UploadPolicy): WebClient
export function takeRegistrationInvite(): string | undefined
export function workspaceClient(
  auth: (action: "workspace", data: Record<string, unknown>) => Promise<unknown>,
  ids?: IdSource,
): Workspaces

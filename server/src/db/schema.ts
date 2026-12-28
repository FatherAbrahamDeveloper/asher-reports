import {
  pgTable, pgEnum, uuid, text, integer, boolean, timestamp, date, jsonb, customType, uniqueIndex, index, serial,
} from 'drizzle-orm/pg-core';

// Money is stored as whole naira (integer). All current reports use whole naira.

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const roleEnum = pgEnum('role', ['SUPER_ADMIN', 'MANAGEMENT', 'STORE_STAFF', 'HOTEL_STAFF', 'RENAMY_STAFF']);
export const userStatusEnum = pgEnum('user_status', ['PENDING', 'ACTIVE', 'REJECTED', 'DEACTIVATED']);
export const businessEnum = pgEnum('business', ['STORE', 'HOTEL', 'RENAMY']);
export const recordSourceEnum = pgEnum('record_source', ['APP', 'IMPORT']);
export const reportStatusEnum = pgEnum('report_status', ['SUBMITTED', 'CORRECTION_ALLOWED']);
export const roomTypeEnum = pgEnum('room_type', ['STANDARD', 'SUITE']);
export const stayEnum = pgEnum('stay_type', ['H2', 'H3', 'H6', 'NIGHT']);
export const bookingStatusEnum = pgEnum('booking_status', ['ACTIVE', 'CANCELLED']);
export const correctionStatusEnum = pgEnum('correction_status', ['PENDING', 'ALLOWED', 'DECLINED', 'USED']);
export const imprestTypeEnum = pgEnum('imprest_type', ['OPENING', 'RECEIVED', 'EXPENSE']);
export const expenseForEnum = pgEnum('expense_for', ['STORE', 'HOTEL', 'GENERAL']);

const stamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
};

export const companies = pgTable('companies', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: businessEnum('code').notNull().unique(),
  name: text('name').notNull(),
  reportTitle: text('report_title').notNull(), // e.g. "ASHER STORES REPORT"
  dayEndHour: integer('day_end_hour').notNull(), // 21 for store, 24 for hotel
  active: boolean('active').notNull().default(true),
  ...stamps,
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  fullName: text('full_name').notNull(),
  username: text('username').unique(),
  email: text('email').unique(),
  phone: text('phone').unique(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role'),
  companyId: uuid('company_id').references(() => companies.id),
  requestedBusiness: businessEnum('requested_business'),
  status: userStatusEnum('status').notNull().default('PENDING'),
  statusReason: text('status_reason'),
  photo: bytea('photo'),
  photoMime: text('photo_mime'),
  photoFaceChecked: boolean('photo_face_checked').notNull().default(false),
  consentAt: timestamp('consent_at', { withTimezone: true }),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  tokenVersion: integer('token_version').notNull().default(0),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  approvedById: uuid('approved_by_id'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...stamps,
}, (t) => [index('users_status_idx').on(t.status)]);

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  familyId: uuid('family_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('refresh_family_idx').on(t.familyId)]);

// ---------- Store ----------
export const storeReports = pgTable('store_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  businessDate: date('business_date').notNull(),
  pos: integer('pos').notNull(),
  cash: integer('cash').notNull(),
  system: integer('system').notNull(),
  margin: integer('margin'),
  transactions: integer('transactions'),
  snooker: integer('snooker'), // null = "--" (no snooker)
  expenses: integer('expenses'),
  shortage: integer('shortage'),
  excess: integer('excess'),
  notes: text('notes'),
  discrepancyReason: text('discrepancy_reason'),
  status: reportStatusEnum('status').notNull().default('SUBMITTED'),
  version: integer('version').notNull().default(1),
  submittedById: uuid('submitted_by_id').references(() => users.id),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  source: recordSourceEnum('source').notNull().default('APP'),
  importRef: text('import_ref'),
  idempotencyKey: text('idempotency_key').unique(),
  ...stamps,
}, (t) => [uniqueIndex('store_report_day_uq').on(t.companyId, t.businessDate)]);

export const storeReportRevisions = pgTable('store_report_revisions', {
  id: uuid('id').primaryKey().defaultRandom(),
  reportId: uuid('report_id').notNull().references(() => storeReports.id, { onDelete: 'cascade' }),
  version: integer('version').notNull(),
  data: jsonb('data').notNull(),
  reason: text('reason'),
  changedById: uuid('changed_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Hotel ----------
export const hotelRooms = pgTable('hotel_rooms', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  number: text('number').notNull(),
  type: roomTypeEnum('type').notNull(),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  ...stamps,
}, (t) => [uniqueIndex('hotel_room_uq').on(t.companyId, t.number)]);

export const hotelRates = pgTable('hotel_rates', {
  id: uuid('id').primaryKey().defaultRandom(),
  roomType: roomTypeEnum('room_type').notNull(),
  stay: stayEnum('stay').notNull(),
  price: integer('price').notNull(),
  effectiveFrom: date('effective_from').notNull(),
  effectiveTo: date('effective_to'),
  createdById: uuid('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const hotelBookings = pgTable('hotel_bookings', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  businessDate: date('business_date').notNull(),
  roomId: uuid('room_id').notNull().references(() => hotelRooms.id),
  stay: stayEnum('stay'),
  referencePrice: integer('reference_price'), // copied at entry so later rate changes never alter history
  amount: integer('amount').notNull(),
  note: text('note'),
  status: bookingStatusEnum('status').notNull().default('ACTIVE'),
  cancelReason: text('cancel_reason'),
  addedAfterSubmit: boolean('added_after_submit').notNull().default(false),
  recordedById: uuid('recorded_by_id').references(() => users.id),
  source: recordSourceEnum('source').notNull().default('APP'),
  importRef: text('import_ref'),
  externalId: text('external_id').unique(), // reserved for future Asher HMS sync
  idempotencyKey: text('idempotency_key').unique(),
  ...stamps,
}, (t) => [index('hotel_booking_day_idx').on(t.companyId, t.businessDate)]);

export const hotelDayReports = pgTable('hotel_day_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  businessDate: date('business_date').notNull(),
  total: integer('total').notNull(),
  bookingCount: integer('booking_count').notNull(),
  status: reportStatusEnum('status').notNull().default('SUBMITTED'),
  submittedById: uuid('submitted_by_id').references(() => users.id),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  source: recordSourceEnum('source').notNull().default('APP'),
  ...stamps,
}, (t) => [uniqueIndex('hotel_day_uq').on(t.companyId, t.businessDate)]);

// ---------- Corrections ----------
export const correctionRequests = pgTable('correction_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  entityType: text('entity_type').notNull(), // STORE_REPORT | HOTEL_DAY
  entityId: uuid('entity_id').notNull(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  reason: text('reason').notNull(),
  status: correctionStatusEnum('status').notNull().default('PENDING'),
  requestedById: uuid('requested_by_id').notNull().references(() => users.id),
  decidedById: uuid('decided_by_id').references(() => users.id),
  decidedAt: timestamp('decided_at', { withTimezone: true }),
  decisionNote: text('decision_note'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Imprest book ----------
export const expenseCategories = pgTable('expense_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull().unique(),
  active: boolean('active').notNull().default(true),
  ...stamps,
});

export const imprestEntries = pgTable('imprest_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  entryDate: date('entry_date').notNull(),
  type: imprestTypeEnum('type').notNull(),
  description: text('description').notNull(),
  categoryId: uuid('category_id').references(() => expenseCategories.id),
  expenseFor: expenseForEnum('expense_for'),
  amount: integer('amount').notNull(),
  receiptNo: text('receipt_no').notNull().unique(),
  paymentMethod: text('payment_method'),
  notes: text('notes'),
  recordedById: uuid('recorded_by_id').references(() => users.id),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  cancelReason: text('cancel_reason'),
  cancelledById: uuid('cancelled_by_id').references(() => users.id),
  source: recordSourceEnum('source').notNull().default('APP'),
  importRef: text('import_ref'),
  ...stamps,
}, (t) => [index('imprest_date_idx').on(t.entryDate)]);

export const receiptCounters = pgTable('receipt_counters', {
  prefix: text('prefix').primaryKey(), // e.g. ASH26
  last: integer('last').notNull().default(0),
});

// Spending recorded before the imprest book started (e.g. the hotel's 2026 expense sheets). Used for history and analytics only.
export const expenseHistory = pgTable('expense_history', {
  id: uuid('id').primaryKey().defaultRandom(),
  business: expenseForEnum('business').notNull(),
  expenseDate: date('expense_date').notNull(),
  category: text('category').notNull(),
  amount: integer('amount').notNull(),
  importRef: text('import_ref'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('expense_history_date_idx').on(t.expenseDate)]);

// ---------- Duty calendar (all businesses) ----------
export const rotaEntries = pgTable('rota_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  companyId: uuid('company_id').notNull().references(() => companies.id),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  dutyDate: date('duty_date').notNull(),
  shift: text('shift').notNull().default('FULL'), // FULL, or MORNING / AFTERNOON on store Sundays
  createdById: uuid('created_by_id').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('rota_user_day_uq').on(t.userId, t.dutyDate), index('rota_company_day_idx').on(t.companyId, t.dutyDate)]);

// ---------- Renamy: work reports and attendance ----------
export const taskStatusEnum = pgEnum('task_status', ['DONE', 'IN_PROGRESS', 'NOT_STARTED']);

export const workReports = pgTable('work_reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workDate: date('work_date').notNull(),
  summary: text('summary').notNull(),
  submittedAt: timestamp('submitted_at', { withTimezone: true }).notNull().defaultNow(),
  ...stamps,
}, (t) => [uniqueIndex('work_report_user_day_uq').on(t.userId, t.workDate)]);

export const workTasks = pgTable('work_tasks', {
  id: uuid('id').primaryKey().defaultRandom(),
  reportId: uuid('report_id').notNull().references(() => workReports.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  status: taskStatusEnum('status').notNull(),
  note: text('note'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const attendance = pgTable('attendance', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workDate: date('work_date').notNull(),
  clockInAt: timestamp('clock_in_at', { withTimezone: true }).notNull(),
  clockOutAt: timestamp('clock_out_at', { withTimezone: true }),
  missedNoticeSeenAt: timestamp('missed_notice_seen_at', { withTimezone: true }),
  adjustedById: uuid('adjusted_by_id').references(() => users.id),
  adjustmentNote: text('adjustment_note'),
  ...stamps,
}, (t) => [uniqueIndex('attendance_user_day_uq').on(t.userId, t.workDate)]);

// ---------- Management notes (private to each person) ----------
export const notes = pgTable('notes', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  body: text('body').notNull(),
  pinned: boolean('pinned').notNull().default(false),
  ...stamps,
}, (t) => [index('notes_owner_idx').on(t.ownerId)]);

// ---------- Audit and settings ----------
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorId: uuid('actor_id'),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  before: jsonb('before'),
  after: jsonb('after'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('audit_created_idx').on(t.createdAt)]);

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---------- Notifications ----------
export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('info'), // info | success | alert | reminder
  title: text('title').notNull(),
  body: text('body'),
  link: text('link'),
  /** Stops the same reminder being sent twice to one person (e.g. "store-missing-2026-12-28"). */
  dedupeKey: text('dedupe_key'),
  readAt: timestamp('read_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index('notifications_user_idx').on(t.userId, t.createdAt),
  uniqueIndex('notifications_dedupe_uq').on(t.userId, t.dedupeKey),
]);

/** One row per phone or browser that accepted lock-screen alerts. */
export const pushSubscriptions = pgTable('push_subscriptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  endpoint: text('endpoint').notNull().unique(),
  p256dh: text('p256dh').notNull(),
  auth: text('auth').notNull(),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

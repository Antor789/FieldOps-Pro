# FieldOps-Pro — Complete Code Review, Refactoring Plan & Backend/Database Setup Guidebook

Prepared for: **Ummet Hasan Antor** (`FieldOps-Pro` Repository Commit `ccfcf2ac4`)  
Tech Stack Inspected: **React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4 + Zustand 5 + Express 4 + Socket.io 4.8 + Leaflet**

## 1. Executive Summary of Code Review

Your frontend prototype is feature-rich, visually cohesive, and deeply localized for Bangladesh (supporting Dhaka traffic multipliers, NBR 15% VAT Mushak-ready quotations, Friday/Saturday & Ramadan shifts, 1.5x Labor Law overtime, Greenweb SMS simulation, and bKash checkout UI).

**Do you need a full frontend rewrite?**  
**No.** Roughly **85% of your UI components, types, and domain utilities (`AutoDispatchEngine.ts`, `routeOptimizer.ts`, `i18n.ts`, `tokenManager.ts`) are well-structured and production-viable.** However, **8 critical state, property-mapping, and architectural bugs** currently prevent data from syncing across tabs and block real backend integration. Fixing those 8 files (about 15% of the codebase) will make the frontend production-ready.

| Review Area | Current Score | Key Strength | Critical Issue to Fix |
| :--- | :--- | :--- | :--- |
| **UI & Bangladesh Localization** | **9.5 / 10** | Bilingual (`en`/`bn`), Dhaka landmarks, 15% NBR VAT, Ramadan shifts, bKash UI | Hardcoded mock strings in header notifications |
| **State Management (Hooks vs Store)** | **5.0 / 10** | `useQuotations` persists to `localStorage`; `useAuthStore` uses Zustand | `useShifts`, `useRoutes`, and `useFeedback` use isolated `useState`—changes vanish when switching sub-tabs |
| **Real-Time WebSocket (`Socket.io`)** | **6.5 / 10** | Working Vite + Express Socket.io relay and live event drawer | Property mismatch (`currentCoordinates` vs `locationPoint`) stops live GPS pins from moving on the map; no tenant room isolation |
| **Auth & RBAC Security** | **6.0 / 10** | JWT + CSRF interceptor in `tokenManager.ts`, 30-min idle timer, 2FA modal | `AuthContext.tsx` forces `isAuthenticated = true` on mount; `ROLE_PERMISSIONS` is missing 5 new modules |
| **Code Hygiene & Dead Code** | **6.5 / 10** | Clean TypeScript interfaces in `src/types/*` | `App.tsx` hides the entire Blueprint & Simulators mode; `useWorkOrders.ts` and `useTelemetrySocket.ts` are unused orphans |

## 2. Eight Critical Bugs Found in the Repository (With Exact Fixes)

### Bug 1: Live WebSocket GPS Updates Never Move Technician Pins on the Map
* **Location:** `src/components/fsm/layout/FSMLayout.tsx` (Lines 387–403) vs. `src/types/fsm.ts` (Line 79)
* **Root Cause:** When `technician:location` arrives over Socket.io, `FSMLayout.tsx` updates `tech.currentCoordinates = { lat, lng }`. However, the `Technician` interface in `src/types/fsm.ts`, `LiveMapDispatcher.tsx`, and `AutoDispatchEngine.ts` reads `tech.locationPoint.latitude` and `tech.locationPoint.longitude`. Because `currentCoordinates` does not exist on `Technician`, live map markers never move.
* **Exact Code Fix in `src/components/fsm/layout/FSMLayout.tsx`:**

```tsx
useSocketEvent('technician:location', (data: any) => {
  if (data?.technicianId && data?.coordinates) {
    setTechnicians((prev) =>
      prev.map((tech) =>
        tech.id === data.technicianId
          ? {
              ...tech,
              locationPoint: {
                ...tech.locationPoint,
                latitude: data.coordinates.lat,
                longitude: data.coordinates.lng,
                landmark: data.landmark || tech.locationPoint.landmark,
              },
              batteryLevel: data.batteryPercent ?? tech.batteryLevel,
              lastPingAt: new Date().toISOString(),
            }
          : tech
      )
    );
  }
});
```

### Bug 2: Route Optimizer & Shift Scheduler Lose State When Switching Sub-Tabs
* **Location:** `src/components/fsm/layout/FSMLayout.tsx` (Lines 667–671 & 696–699), `src/hooks/useRoutes.ts`, `src/hooks/useShifts.ts`, `src/hooks/useLeaves.ts`, and `src/hooks/useFeedback.ts`
* **Root Cause:** `useRoutes()` and `useShifts()` use local `React.useState(...)` inside each hook call instead of a shared Zustand store or Context. In `FSMLayout.tsx`, when you optimize a route in `<RoutePlanner />` (`routesTab === 'planner'`) and click the `📊 Optimization Results` button (`routesTab === 'result'`), `<RoutePlanner />` unmounts, destroying its state, and `<RouteOptimizationResult />` mounts with a fresh copy of `INITIAL_ROUTES`. The exact same bug occurs when applying a shift template in `<ShiftScheduler />` and switching back to `<ShiftManagement />`.
* **Exact Code Fix (Convert `useRoutes.ts` and `useShifts.ts` to Zustand or `localStorage`-backed stores):**

```ts
// Replace src/hooks/useRoutes.ts with a shared Zustand store:
import { create } from 'zustand';
import { Route, RouteStop, OptimizationSavings } from '../types/routes';
import { INITIAL_ROUTES } from '../data/mockRouteData';

interface RoutesState {
  routes: Route[];
  selectedRouteId: string;
  selectRoute: (id: string) => void;
  updateRouteStops: (routeId: string, updatedStops: RouteStop[]) => void;
  saveOptimizedRoute: (
    routeId: string,
    optimizedStops: RouteStop[],
    savings: OptimizationSavings,
    optDistKm: number,
    optTimeMins: number
  ) => void;
}

export const useRoutesStore = create<RoutesState>((set) => ({
  routes: INITIAL_ROUTES,
  selectedRouteId: INITIAL_ROUTES[0].id,
  selectRoute: (id) => set({ selectedRouteId: id }),
  updateRouteStops: (routeId, updatedStops) =>
    set((state) => ({
      routes: state.routes.map((r) => (r.id === routeId ? { ...r, stops: updatedStops } : r)),
    })),
  saveOptimizedRoute: (routeId, optimizedStops, savings, optDistKm, optTimeMins) =>
    set((state) => ({
      routes: state.routes.map((r) =>
        r.id === routeId
          ? {
              ...r,
              stops: optimizedStops,
              isOptimized: true,
              totalDistanceKm: optDistKm,
              totalTimeMins: optTimeMins,
              optimizationSavings: savings,
            }
          : r
      ),
    })),
}));

export function useRoutes() {
  const store = useRoutesStore();
  const selectedRoute = store.routes.find((r) => r.id === store.selectedRouteId) || store.routes[0];
  return { ...store, selectedRoute };
}
```

### Bug 3: Always-Logged-In Bypass & Split Auth State
* **Location:** `src/contexts/AuthContext.tsx` (Lines 63–87) & `src/stores/authStore.ts`
* **Root Cause:** Line 65 of `AuthContext.tsx` evaluates `return !!token || true;`, and lines 75–87 automatically generate a mock JWT for `DEFAULT_USERS[0]` whenever `localStorage` is empty. If a user logs out and refreshes the browser, they are automatically logged back in as Super Admin. Additionally, `AuthContext.tsx` maintains its own `useState` while only partially calling `useAuthStore.getState()`.
* **Exact Code Fix in `src/contexts/AuthContext.tsx`:**
  1. Change line 65 to `return !!token && !tokenManager.isTokenExpired(token);` (or gate the auto-demo login behind an environment flag `import.meta.env.VITE_DEMO_AUTO_LOGIN === 'true'`).
  2. Remove duplicate `useState` fields in `AuthContext.tsx` and read/write `user`, `tokens`, `isAuthenticated`, `loginHistory`, and `twoFactorConfig` directly from `useAuthStore`.

### Bug 4: Unreachable Architecture Blueprint & Simulator Mode in `src/App.tsx`
* **Location:** `src/App.tsx` (Lines 12–22)
* **Root Cause:** `App.tsx` initializes `const [activeTab, setActiveTab] = useState<'app' | 'blueprint' | 'simulators'>('app')` and immediately returns `<FSMFrontendDashboard />` on line 21 without passing `setActiveTab`. This makes the entire Blueprint documentation viewer (`SectionViewer.tsx`) and the 4 interactive simulators (`DispatchSimulator`, `TelemetrySimulator`, `MultiTenancySandbox`, `DevOpsCalculator`) unreachable in the browser.
* **Exact Code Fix:** Pass `onOpenSimulators={() => setActiveTab('simulators')}` and `onOpenBlueprint={() => setActiveTab('blueprint')}` into `<FSMFrontendDashboard />` -> `<FSMHeader />`, and add a **"Back to Live FSM App"** button inside `src/components/Header.tsx`.

### Bug 5: Disconnected Audit Logger (`useAuditLogger.ts` vs. `useAuditLog.ts`)
* **Location:** `src/hooks/useAuditLogger.ts` (Line 4) & `src/hooks/useAuditLog.ts` (Line 10)
* **Root Cause:** `useAuditLogger()` writes new audit entries into `localStorage` under `fieldops_frontend_audit_buffer`, but `useAuditLog()` initializes `const [logs] = useState<AuditEntry[]>(INITIAL_AUDIT_ENTRIES)` and never reads `fieldops_frontend_audit_buffer`.
* **Exact Code Fix in `src/hooks/useAuditLog.ts`:**

```ts
const [logs, setLogs] = useState<AuditEntry[]>(() => {
  try {
    const buffered = localStorage.getItem('fieldops_frontend_audit_buffer');
    const parsed: AuditEntry[] = buffered ? JSON.parse(buffered) : [];
    return [...parsed, ...INITIAL_AUDIT_ENTRIES];
  } catch {
    return INITIAL_AUDIT_ENTRIES;
  }
});
```

### Bug 6: Orphan / Unused Hooks & Duplicate Context Directories
* **Location:** `src/hooks/useWorkOrders.ts`, `src/hooks/useTelemetrySocket.ts`, `src/router/ProtectedRoute.tsx`, and `src/contexts/` vs. `src/context/`
* **Root Cause:**
  1. `useWorkOrders.ts` and `useTelemetrySocket.ts` are never imported anywhere; `FSMLayout.tsx` re-implements `workOrders` state inline.
  2. You have two separate context folders (`src/context/` with 4 providers and `src/contexts/` with `AuthContext.tsx`).
* **Fix:** Move `src/contexts/AuthContext.tsx` into `src/context/AuthContext.tsx`, wire `useWorkOrders(currentTenant.id)` inside `FSMLayout.tsx` instead of raw `useState(INITIAL_WORK_ORDERS)`, and integrate `ProtectedRoute.tsx` around role-restricted views.

### Bug 7: Outdated RBAC Permission Matrix (`src/utils/authGuard.ts`)
* **Location:** `src/utils/authGuard.ts` (Lines 58–83) & `src/components/fsm/layout/FSMSidebar.tsx`
* **Root Cause:** The 5 core modules (`shifts`, `routes`, `quotations`, `contracts`, `feedback`) are missing from `ROLE_PERMISSIONS` in `authGuard.ts`, and `FSMSidebar.tsx` renders all 17 menu items regardless of `user.role`.
* **Exact Code Fix in `src/utils/authGuard.ts`:**

```ts
export const ROLE_PERMISSIONS: Record<UserRole, string[]> = {
  super_admin: ['*'],
  admin: ['*'],
  manager: [
    'dashboard', 'work-orders', 'technicians', 'shifts', 'routes',
    'customers', 'feedback', 'contracts', 'quotations', 'live-map',
    'schedule', 'inventory', 'reports',
  ],
  dispatcher: [
    'dashboard', 'work-orders', 'technicians', 'shifts', 'routes',
    'customers', 'live-map', 'schedule',
  ],
  technician: ['field-pwa', 'work-orders', 'routes', 'shifts', 'inventory'],
  accountant: ['dashboard', 'quotations', 'contracts', 'reports', 'customers', 'audit'],
  customer: ['customer-portal', 'feedback', 'quotations'],
};
```

### Bug 8: Unauthenticated Multi-Tenant WebSocket Broadcast (`server.ts` & `vite.config.ts`)
* **Location:** `server.ts` (Lines 17–47)
* **Root Cause:** `socket.broadcast.emit(eventName, payload)` broadcasts every event to every connected browser tab across all tenants, with `cors: { origin: '*' }` and no JWT verification.
* **Exact Code Fix:** Authenticate socket connections using JWT handshake middleware and scope broadcasts to tenant rooms (`socket.to(\`tenant:\${socket.data.tenantId}\`).emit(...)`)—full code provided in Section 4 below.

## 3. Database Architecture & Complete Prisma Schema (PostgreSQL + PostGIS)

To support **FieldOps-Pro**'s 7 core modules, multi-tenant white-labeling, Bangladesh labor/overtime rules, and NBR 15% VAT compliance, use **PostgreSQL 16 (with PostGIS extension)** + **Prisma ORM** + **Redis** (for live technician GPS caching & Socket.io pub/sub).

### 3.1 Install Backend & Database Dependencies

Run these commands in your project root:

```bash
# Core Backend, Auth, Validation & Cron Jobs
npm install cors helmet compression cookie-parser bcryptjs jsonwebtoken node-cron ioredis

# Database ORM (Prisma)
npm install @prisma/client
npm install -D prisma @types/cors @types/compression @types/cookie-parser @types/bcryptjs @types/jsonwebtoken @types/node-cron

# Initialize Prisma with PostgreSQL
npx prisma init --datasource-provider postgresql
```

### 3.2 Complete Production `prisma/schema.prisma`

Save the following schema to `prisma/schema.prisma`:

```prisma
generator client {
  provider        = "prisma-client-js"
  previewFeatures = ["postgresqlExtensions"]
}

datasource db {
  provider   = "postgresql"
  url        = env("DATABASE_URL")
  extensions = [postgis]
}

enum TenantTier {
  STANDARD
  PRO
  ENTERPRISE
}

enum UserRole {
  SUPER_ADMIN
  COMPANY_ADMIN
  MANAGER
  DISPATCHER
  TECHNICIAN
  ACCOUNTANT
  CUSTOMER
}

enum DutyStatus {
  ONLINE
  BUSY
  ON_BREAK
  OFFLINE
}

enum WorkOrderPriority {
  LOW
  MEDIUM
  HIGH
  CRITICAL
  EMERGENCY
}

enum WorkOrderStatus {
  PENDING
  ASSIGNED
  EN_ROUTE
  IN_PROGRESS
  COMPLETED
  CANCELLED
}

enum PaymentStatus {
  UNPAID
  PAID_BKASH
  PAID_NAGAD
  PAID_UPAY
  PAID_SSLCOMMERZ
  PAID_CASH
}

enum ShiftType {
  MORNING
  EVENING
  NIGHT
  RAMADAN_SPECIAL
  ON_CALL
  OFF
}

enum ContractStatus {
  DRAFT
  ACTIVE
  EXPIRING_SOON
  EXPIRED
  RENEWED
  TERMINATED
}

enum QuotationStatus {
  DRAFT
  SENT
  VIEWED
  APPROVED
  REJECTED
  CONVERTED
}

// 1. MULTI-TENANT WHITE-LABEL CONFIGURATION
model Tenant {
  id               String      @id @default(uuid())
  name             String
  domain           String      @unique
  tier             TenantTier  @default(PRO)
  primaryColor     String      @default("#4F46E5")
  logoUrl          String?
  nbrBinNumber     String?     // e.g. "002938102-0101" for Mushak 6.3 VAT
  maxTechnicians   Int         @default(50)
  smsSenderId      String?     // Greenweb BD masking/non-masking ID
  bkashMerchantNo  String?
  createdAt        DateTime    @default(now())
  updatedAt        DateTime    @updatedAt

  users            User[]
  technicians      Technician[]
  customers        Customer[]
  sites            Site[]
  workOrders       WorkOrder[]
  quotations       Quotation[]
  contracts        Contract[]
  shifts           Shift[]
  routes           RoutePlan[]
  inventoryItems   InventoryItem[]
  feedbacks        Feedback[]
  auditLogs        AuditLog[]
}

// 2. USERS, AUTHENTICATION & 2FA
model User {
  id                 String    @id @default(uuid())
  tenantId           String
  tenant             Tenant    @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  email              String    @unique
  phone              String    @unique // Normalized BD format: 01XXXXXXXXX
  passwordHash       String
  firstName          String
  lastName           String
  role               UserRole  @default(DISPATCHER)
  isTwoFactorEnabled Boolean   @default(false)
  twoFactorSecret    String?
  backupCodes        String[]
  failedAttempts     Int       @default(0)
  lockoutUntil       DateTime?
  lastLoginAt        DateTime?
  createdAt          DateTime  @default(now())
  updatedAt          DateTime  @updatedAt

  technicianProfile  Technician?
  auditLogs          AuditLog[]

  @@index([tenantId, role])
}

// 3. FIELD TECHNICIANS & LIVE TELEMETRY
model Technician {
  id                   String      @id @default(uuid())
  tenantId             String
  tenant               Tenant      @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  userId               String      @unique
  user                 User        @relation(fields: [userId], references: [id], onDelete: Cascade)
  skills               String[]    // e.g. ["HVAC_MAINTENANCE", "FIBER_SPLICING", "HIGH_VOLTAGE"]
  vehicleType          String      // e.g. "Response Van #104", "Motorbike Unit #02"
  vehicleParts         String[]
  dutyStatus           DutyStatus  @default(OFFLINE)
  batteryLevel         Int         @default(100)
  networkStatus        String      @default("ONLINE_4G")
  latitude             Float       @default(23.7925)
  longitude            Float       @default(90.4078)
  currentLandmark      String?
  lastPingAt           DateTime    @default(now())
  activeWorkOrderCount Int         @default(0)
  maxCapacity          Int         @default(5)
  hourlyRateBDT        Float       @default(250) // Used for 1.5x Labor Law Overtime calculation

  workOrders           WorkOrder[]
  shifts               Shift[]
  leaves               LeaveRequest[]
  telemetryLogs        TelemetryLog[]
  routePlans           RoutePlan[]

  @@index([tenantId, dutyStatus])
}

model TelemetryLog {
  id             String     @id @default(uuid())
  tenantId       String
  technicianId   String
  technician     Technician @relation(fields: [technicianId], references: [id], onDelete: Cascade)
  latitude       Float
  longitude      Float
  speedKmh       Float      @default(0)
  headingDegrees Float      @default(0)
  batteryLevel   Int
  networkSignal  String?
  recordedAt     DateTime   @default(now())

  @@index([technicianId, recordedAt(sort: Desc)])
}

// 4. CUSTOMERS & SERVICE SITES
model Customer {
  id           String      @id @default(uuid())
  tenantId     String
  tenant       Tenant      @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  name         String
  nameBn       String?
  email        String?
  phoneBd      String      // e.g. 01711XXXXXX
  nbrBin       String?
  address      String
  division     String      @default("Dhaka")
  createdAt    DateTime    @default(now())

  sites        Site[]
  workOrders   WorkOrder[]
  quotations   Quotation[]
  contracts    Contract[]
  feedbacks    Feedback[]

  @@index([tenantId, phoneBd])
}

model Site {
  id                   String      @id @default(uuid())
  tenantId             String
  tenant               Tenant      @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customerId           String
  customer             Customer    @relation(fields: [customerId], references: [id], onDelete: Cascade)
  siteName             String
  addressLine          String
  division             String      @default("Dhaka")
  district             String      @default("Dhaka")
  thanaUpazila         String      @default("Gulshan")
  landmark             String?
  latitude             Float
  longitude            Float
  geofenceRadiusMeters Int         @default(150)

  workOrders           WorkOrder[]
}

// 5. WORK ORDERS, SLA DISPATCH & PROOF OF WORK
model WorkOrder {
  id                   String            @id @default(uuid())
  workOrderNumber      String            @unique // e.g. "WO-9045"
  trackingToken        String            @unique @default(cuid())
  tenantId             String
  tenant               Tenant            @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customerId           String
  customer             Customer          @relation(fields: [customerId], references: [id])
  siteId               String
  site                 Site              @relation(fields: [siteId], references: [id])
  assignedTechnicianId String?
  assignedTechnician   Technician?       @relation(fields: [assignedTechnicianId], references: [id])
  contractId           String?
  contract             Contract?         @relation(fields: [contractId], references: [id])

  title                String
  description          String
  priority             WorkOrderPriority @default(HIGH)
  status               WorkOrderStatus   @default(PENDING)
  requiredSkills       String[]
  requiredParts        String[]
  estimatedDurationMin Int               @default(60)
  slaDeadline          DateTime
  pricingEstimatedBDT  Float
  vatAmountBDT         Float             @default(0) // 15% NBR VAT
  paymentStatus        PaymentStatus     @default(UNPAID)
  paymentTrxId         String?
  paidAt               DateTime?

  createdAt            DateTime          @default(now())
  updatedAt            DateTime          @updatedAt

  proofOfWork          ProofOfWork?
  feedback             Feedback?

  @@index([tenantId, status, priority])
  @@index([assignedTechnicianId, status])
}

model ProofOfWork {
  id                 String    @id @default(uuid())
  workOrderId        String    @unique
  workOrder          WorkOrder @relation(fields: [workOrderId], references: [id], onDelete: Cascade)
  signatureDataUrl   String?   // Client digital signature base64/S3 URL
  photoUrls          String[]
  checklistJson      Json      // Completed inspection items
  checkinLat         Float
  checkinLng         Float
  checkinAt          DateTime  @default(now())
  checkoutAt         DateTime?
}

// 6. RECURRING MAINTENANCE & AMC CONTRACTS
model Contract {
  id                  String         @id @default(uuid())
  contractNumber      String         @unique // e.g. "AMC-2026-001"
  tenantId            String
  tenant              Tenant         @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customerId          String
  customer            Customer       @relation(fields: [customerId], references: [id])
  title               String
  industryCategory    String         // HVAC, GENERATOR, LIFT, FIRE_SAFETY, ISP
  status              ContractStatus @default(ACTIVE)
  frequency           String         // MONTHLY, QUARTERLY, BI_ANNUAL
  startDate           DateTime
  endDate             DateTime
  nextScheduledDate   DateTime
  annualValueBDT      Float
  slaResponseMins     Int            @default(120)
  coveredAssetsJson   Json           // List of chillers, lifts, or generators covered
  autoRenew           Boolean        @default(true)
  createdAt           DateTime       @default(now())
  updatedAt           DateTime       @updatedAt

  workOrders          WorkOrder[]

  @@index([tenantId, status, nextScheduledDate])
}

// 7. QUOTATIONS & BDT ESTIMATES (15% NBR VAT)
model Quotation {
  id                      String          @id @default(uuid())
  quotationNumber         String          @unique // e.g. "QT-2026-001"
  tenantId                String
  tenant                  Tenant          @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  customerId              String
  customer                Customer        @relation(fields: [customerId], references: [id])
  status                  QuotationStatus @default(DRAFT)
  issueDate               DateTime        @default(now())
  validUntil              DateTime
  sectionsJson            Json            // Line items grouped by section
  subtotalBDT             Float
  discountType            String          @default("percentage")
  discountValue           Float           @default(0)
  discountAmountBDT       Float           @default(0)
  includeVat              Boolean         @default(true)
  vatRate                 Float           @default(0.15) // 15% NBR Standard
  vatAmountBDT            Float
  totalBDT                Float
  clientSignatureUrl      String?
  approvedAt              DateTime?
  rejectedAt              DateTime?
  rejectionReason         String?
  convertedToWorkOrderId  String?
  notes                   String?
  terms                   String?
  createdAt               DateTime        @default(now())
  updatedAt               DateTime        @updatedAt

  @@index([tenantId, status])
}

// 8. BANGLADESH SHIFT, RAMADAN & 1.5x OVERTIME ROSTER
model Shift {
  id             String     @id @default(uuid())
  tenantId       String
  tenant         Tenant     @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  technicianId   String
  technician     Technician @relation(fields: [technicianId], references: [id], onDelete: Cascade)
  date           DateTime   @db.Date
  shiftType      ShiftType  @default(MORNING)
  startTime      String     // e.g. "08:00" or Ramadan "09:00"
  endTime        String     // e.g. "17:00" or Ramadan "15:30"
  zone           String     @default("Dhaka North")
  regularHours   Float      @default(8.0)
  overtimeHours  Float      @default(0.0) // Paid at 1.5x hourlyRateBDT per BD Labor Act 2006 Sec 108
  isGovtHoliday  Boolean    @default(false)
  notes          String?
  createdAt      DateTime   @default(now())

  @@unique([technicianId, date])
  @@index([tenantId, date])
}

model LeaveRequest {
  id             String     @id @default(uuid())
  tenantId       String
  technicianId   String
  technician     Technician @relation(fields: [technicianId], references: [id], onDelete: Cascade)
  leaveType      String     // CASUAL, SICK, ANNUAL, FESTIVAL_EID
  startDate      DateTime   @db.Date
  endDate        DateTime   @db.Date
  reason         String
  status         String     @default("PENDING") // PENDING, APPROVED, REJECTED
  createdAt      DateTime   @default(now())
}

// 9. DHAKA ROUTE OPTIMIZER (TSP AI)
model RoutePlan {
  id                  String     @id @default(uuid())
  tenantId            String
  tenant              Tenant     @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  technicianId        String
  technician          Technician @relation(fields: [technicianId], references: [id])
  routeDate           DateTime   @db.Date
  isOptimized         Boolean    @default(false)
  stopsJson           Json       // Ordered RouteStop[] array
  totalDistanceKm     Float
  totalTimeMins       Int
  savedDistanceKm     Float      @default(0)
  savedTimeMins       Int        @default(0)
  savedFuelBDT        Float      @default(0)
  sharedLink          String?
  createdAt           DateTime   @default(now())

  @@index([tenantId, routeDate])
}

// 10. BILINGUAL CUSTOMER FEEDBACK & NPS
model Feedback {
  id             String    @id @default(uuid())
  tenantId       String
  tenant         Tenant    @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  workOrderId    String    @unique
  workOrder      WorkOrder @relation(fields: [workOrderId], references: [id])
  customerId     String
  customer       Customer  @relation(fields: [customerId], references: [id])
  npsScore       Int       // 0 to 10 (9-10 Promoter, 7-8 Passive, 0-6 Detractor)
  starRating     Int       // 1 to 5
  commentBn      String?
  commentEn      String?
  submittedLang  String    @default("bn")
  createdAt      DateTime  @default(now())

  @@index([tenantId, npsScore])
}

// 11. INVENTORY & AUDIT TRAIL
model InventoryItem {
  id             String   @id @default(uuid())
  tenantId       String
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  sku            String   @unique
  name           String
  category       String
  quantityInWarehouse Int @default(0)
  reorderPoint   Int      @default(5)
  unitPriceBDT   Float
  updatedAt      DateTime @updatedAt
}

model AuditLog {
  id             String   @id @default(uuid())
  tenantId       String
  tenant         Tenant   @relation(fields: [tenantId], references: [id], onDelete: Cascade)
  userId         String?
  user           User?    @relation(fields: [userId], references: [id])
  action         String
  category       String
  severity       String   @default("info")
  resourceType   String
  resourceId     String
  description    String
  descriptionBn  String?
  metadataJson   Json
  createdAt      DateTime @default(now())

  @@index([tenantId, createdAt(sort: Desc)])
}
```

## 4. Production Backend Architecture (`server.ts` Upgrade Guide)

Your current `server.ts` already runs Express + Socket.io + Vite middleware on port 3000. Below is the complete upgrade blueprint to turn `server.ts` into a full production backend.

### 4.1 Environment Variables (`.env`)

Create a `.env` file in the root directory:

```ini
NODE_ENV=development
PORT=3000

# PostgreSQL 16 + PostGIS Connection (Supabase / Neon / Local Docker)
DATABASE_URL="postgresql://postgres:password@localhost:5432/fieldops_pro?schema=public"

# Redis (For Live GPS Telemetry Cache & Socket.io Adapter)
REDIS_URL="redis://localhost:6379"

# JWT Secrets
JWT_ACCESS_SECRET="replace_with_64_char_random_hex_access_secret"
JWT_REFRESH_SECRET="replace_with_64_char_random_hex_refresh_secret"
CLIENT_ORIGIN="http://localhost:3000"

# Bangladesh Greenweb Bulk SMS Gateway (http://api.greenweb.com.bd/api.php)
GREENWEB_SMS_TOKEN="your_greenweb_bd_api_token"

# bKash Tokenized Checkout API (Sandbox / Production)
BKASH_BASE_URL="https://tokenized.sandbox.bka.sh/v1.2.0-beta"
BKASH_APP_KEY="your_bkash_app_key"
BKASH_APP_SECRET="your_bkash_app_secret"
BKASH_USERNAME="your_bkash_username"
BKASH_PASSWORD="your_bkash_password"
```

### 4.2 Upgraded `server.ts` with JWT Auth, Multi-Tenant Socket Rooms, REST API & AMC Cron

Replace or extend `server.ts` with this structured architecture:

```ts
import express, { Request, Response, NextFunction } from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import cron from 'node-cron';
import { PrismaClient } from '@prisma/client';
import { executeAutoDispatchEngine } from './src/lib/AutoDispatchEngine';
import { nearestNeighborTSP } from './src/utils/routeOptimizer';

const prisma = new PrismaClient();
const JWT_SECRET = process.env.JWT_ACCESS_SECRET || 'dev_secret_key';

export interface AuthRequest extends Request {
  user?: { sub: string; tenantId: string; role: string; email: string };
}

// 1. JWT Authentication & Multi-Tenant Isolation Middleware
function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Missing Authorization Bearer token' });
  }
  try {
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET) as AuthRequest['user'];
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired access token' });
  }
}

// 2. Real Greenweb Bangladesh SMS Gateway Dispatcher
async function sendRealGreenwebSMS(phoneBd: string, message: string) {
  const token = process.env.GREENWEB_SMS_TOKEN;
  if (!token) {
    console.log(`[Greenweb Dev Fallback] -> +88${phoneBd}: ${message}`);
    return { status: 'SIMULATED' };
  }
  const url = `http://api.greenweb.com.bd/api.php?token=${encodeURIComponent(token)}&to=${encodeURIComponent(phoneBd)}&message=${encodeURIComponent(message)}`;
  const res = await fetch(url);
  const text = await res.text();
  return { status: text };
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: process.env.CLIENT_ORIGIN || true, credentials: true }));
  app.use(express.json({ limit: '5mb' }));

  // 3. Multi-Tenant Authenticated Socket.io Setup
  const io = new SocketIOServer(server, {
    cors: { origin: process.env.CLIENT_ORIGIN || true, methods: ['GET', 'POST'] },
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      // Allow dev fallback assigned to default tenant room
      socket.data.tenantId = 'tenant-dhaka-hq';
      return next();
    }
    try {
      const payload = jwt.verify(token, JWT_SECRET) as any;
      socket.data.tenantId = payload.tenantId;
      socket.data.userId = payload.sub;
      next();
    } catch {
      next(new Error('Unauthorized socket handshake'));
    }
  });

  io.on('connection', (socket) => {
    const tenantRoom = `tenant:${socket.data.tenantId}`;
    socket.join(tenantRoom);

    // Relay events strictly inside the same Tenant's isolated room
    const realtimeEvents = [
      'work_order:created',
      'work_order:assigned',
      'work_order:status_changed',
      'work_order:completed',
      'technician:location',
      'technician:online',
      'technician:offline',
      'payment:received',
      'notification:new',
      'chat:message',
      'system:alert',
    ];

    realtimeEvents.forEach((eventName) => {
      socket.on(eventName, async (payload) => {
        socket.to(tenantRoom).emit(eventName, payload);

        // Persist live GPS telemetry pings in database
        if (eventName === 'technician:location' && payload?.technicianId && payload?.coordinates) {
          await prisma.technician.updateMany({
            where: { id: payload.technicianId, tenantId: socket.data.tenantId },
            data: {
              latitude: payload.coordinates.lat,
              longitude: payload.coordinates.lng,
              batteryLevel: payload.batteryPercent ?? 85,
              currentLandmark: payload.landmark,
              lastPingAt: new Date(),
            },
          }).catch(() => {});
        }
      });
    });
  });

  // 4. Core REST API Routes (/api/v1/*)

  // GET & POST Work Orders
  app.get('/api/v1/work-orders', requireAuth, async (req: AuthRequest, res) => {
    const orders = await prisma.workOrder.findMany({
      where: { tenantId: req.user!.tenantId },
      include: { customer: true, site: true, assignedTechnician: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(orders);
  });

  app.post('/api/v1/work-orders', requireAuth, async (req: AuthRequest, res) => {
    const tenantId = req.user!.tenantId;
    const order = await prisma.workOrder.create({
      data: {
        ...req.body,
        tenantId,
        workOrderNumber: `WO-${Date.now().toString().slice(-5)}`,
        vatAmountBDT: Math.round((req.body.pricingEstimatedBDT || 0) * 0.15),
      },
    });
    io.to(`tenant:${tenantId}`).emit('work_order:created', order);
    res.status(201).json(order);
  });

  // PATCH Work Order Status + Auto-Send Bilingual Bangla NPS SMS on Completion
  app.patch('/api/v1/work-orders/:id/status', requireAuth, async (req: AuthRequest, res) => {
    const { status, assignedTechnicianId } = req.body;
    const tenantId = req.user!.tenantId;

    const updated = await prisma.workOrder.update({
      where: { id: req.params.id },
      data: {
        status,
        ...(assignedTechnicianId ? { assignedTechnicianId } : {}),
      },
      include: { customer: true },
    });

    io.to(`tenant:${tenantId}`).emit('work_order:status_changed', {
      workOrderId: updated.workOrderNumber,
      newStatus: updated.status,
    });

    // Trigger automated Bengali SMS feedback link when job is COMPLETED
    if (status === 'COMPLETED' && updated.customer?.phoneBd) {
      const feedbackUrl = `https://fieldops.bd/feedback/${updated.trackingToken}`;
      const smsBn = `প্রিয় ${updated.customer.name}, আপনার সার্ভিস (#${updated.workOrderNumber}) সম্পন্ন হয়েছে। আমাদের কাজের মান রেটিং দিন: ${feedbackUrl}`;
      await sendRealGreenwebSMS(updated.customer.phoneBd, smsBn);
    }

    res.json(updated);
  });

  // POST AI Auto-Dispatch Solver Endpoint
  app.post('/api/v1/dispatch/auto', requireAuth, async (req: AuthRequest, res) => {
    const { workOrder, candidates } = req.body;
    const solution = executeAutoDispatchEngine(workOrder, candidates);
    res.json(solution);
  });

  // POST Dhaka TSP Route Optimizer Endpoint
  app.post('/api/v1/routes/optimize', requireAuth, async (req: AuthRequest, res) => {
    const { stops, startLocation, endLocation, startTimeStr } = req.body;
    const result = nearestNeighborTSP(stops, startLocation, endLocation, startTimeStr);
    res.json(result);
  });

  // POST Quotations with NBR 15% VAT Calculation
  app.post('/api/v1/quotations', requireAuth, async (req: AuthRequest, res) => {
    const tenantId = req.user!.tenantId;
    const { subtotalBDT, discountAmountBDT = 0, includeVat = true } = req.body;
    const taxable = Math.max(0, subtotalBDT - discountAmountBDT);
    const vatAmountBDT = includeVat ? Math.round(taxable * 0.15) : 0;
    const totalBDT = taxable + vatAmountBDT;

    const quote = await prisma.quotation.create({
      data: {
        ...req.body,
        tenantId,
        vatAmountBDT,
        totalBDT,
      },
    });
    res.status(201).json(quote);
  });

  // 5. Automated Daily Cron Job: Recurring AMC Work Order Generator (Runs at 06:00 AM Dhaka Time)
  cron.schedule('0 6 * * *', async () => {
    const today = new Date();
    const dueContracts = await prisma.contract.findMany({
      where: {
        status: 'ACTIVE',
        nextScheduledDate: { lte: today },
      },
      include: { customer: { include: { sites: true } } },
    });

    for (const contract of dueContracts) {
      const primarySite = contract.customer.sites[0];
      if (!primarySite) continue;

      await prisma.workOrder.create({
        data: {
          workOrderNumber: `WO-AMC-${Date.now().toString().slice(-4)}`,
          tenantId: contract.tenantId,
          customerId: contract.customerId,
          siteId: primarySite.id,
          contractId: contract.id,
          title: `[Scheduled AMC] ${contract.title}`,
          description: `Automated ${contract.frequency} preventive maintenance under ${contract.contractNumber}`,
          priority: 'HIGH',
          status: 'PENDING',
          requiredSkills: [contract.industryCategory],
          requiredParts: [],
          slaDeadline: new Date(Date.now() + contract.slaResponseMins * 60 * 1000),
          pricingEstimatedBDT: 0,
        },
      });

      // Advance nextScheduledDate by 1 month (MONTHLY) or 3 months (QUARTERLY)
      const nextDate = new Date(contract.nextScheduledDate);
      nextDate.setMonth(nextDate.getMonth() + (contract.frequency === 'MONTHLY' ? 1 : 3));
      await prisma.contract.update({
        where: { id: contract.id },
        data: { nextScheduledDate: nextDate },
      });
    }
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[FieldOps Pro] Full-Stack Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
```

## 5. Step-by-Step Execution Checklist (What to Do First)

1. **Step 1 — Fix the 3 High-Impact Frontend Bugs Today (Takes 30 Minutes):**
   - Fix `locationPoint` in `src/components/fsm/layout/FSMLayout.tsx` (Line 393) so live WebSocket GPS updates move the map pins.
   - Convert `src/hooks/useRoutes.ts` and `src/hooks/useShifts.ts` to Zustand stores so route optimizations and shift templates persist across tabs.
   - Update `ROLE_PERMISSIONS` in `src/utils/authGuard.ts` to include `'shifts'`, `'routes'`, `'quotations'`, `'contracts'`, and `'feedback'`.
2. **Step 2 — Deploy the Frontend Prototype on Vercel for Client Demos (Takes 10 Minutes):**
   - Because `vite.config.ts` and `socketService.ts` already fall back gracefully to local simulation when the backend is offline, you can deploy the static Vite build (`npm run build`) to Vercel immediately and share the live link with the 10 companies from your Gmail drafts.
3. **Step 3 — Provision Managed PostgreSQL (Supabase or Neon Free Tier) & Run Prisma (Takes 20 Minutes):**
   - Create a free PostgreSQL database on **Supabase** or **Neon.tech**, enable the `postgis` extension in the SQL Editor (`CREATE EXTENSION IF NOT EXISTS postgis;`), paste the `DATABASE_URL` into `.env`, and run:
     ```bash
     npx prisma migrate dev --name init_fieldops_pro
     npx prisma generate
     ```
4. **Step 4 — Connect Frontend Hooks to `/api/v1/*` via `apiClient` (`src/utils/tokenManager.ts`):**
   - Notice that `src/utils/tokenManager.ts` already exports a pre-configured `apiClient` (Axios instance with JWT Bearer + CSRF + automatic 401 Refresh Token rotation). Simply point `useWorkOrders`, `useQuotations`, `useShifts`, and `useRoutes` to `apiClient.get('/v1/...')` instead of raw `fetch('http://localhost:5000/...')`.

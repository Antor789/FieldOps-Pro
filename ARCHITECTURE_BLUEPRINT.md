# FieldOps-Pro — Complete System Design & Enterprise Architecture Blueprint

Prepared for: **Ummet Hasan Antor**

System Scope: **Bangladesh & South Asia Enterprise Field Service Management (FSM) Platform (v3.4)**

Architecture Pattern: **Multi-Tenant Modular Monolith (Phase 1 MVP) → Event-Driven Spatial Microservices (Phase 2 Scale)**

## 1. High-Level 5-Tier System Architecture

**FieldOps-Pro** is architected across **5 distinct layers** so that the same codebase can be deployed either as a **Multi-Tenant SaaS** or as a **Single-Tenant White-Label Enterprise Instance** (for clients like Tritech, Link3, Energypac, Property Lifts, or Walton WISD).

```
+===================================================================================================+
|                                  TIER 1: CLIENT PRESENTATION LAYER                                |
|---------------------------------------------------------------------------------------------------|
|  [1. Dispatcher Web Console]   [2. Field Tech Mobile PWA]   [3. Customer Live Portal]  [4. Sim]   |
|  - 17 Operational Modules      - Offline Queue (IndexedDB)  - Live Tech GPS & ETA      - AI &     |
|  - Kanban + Split Leaflet Map  - Geo-Fenced Check-In/Out    - Digital Quote Approval     DevOps   |
|  - Bilingual UI (EN / বাংলা)    - On-Screen Client Sign-Off  - bKash Checkout + NPS       Sandboxes|
+=================================================+=================================================+
                                                  |
                        HTTPS REST (/api/v1/*)    |    WSS Real-Time (Socket.io v4 Rooms)
                        JWT Bearer + X-CSRF-Token |    Tenant Room Isolation (tenant:{id})
                                                  v
+===================================================================================================+
|                        TIER 2: API GATEWAY, AUTH & REAL-TIME RELAY (server.ts)                    |
|---------------------------------------------------------------------------------------------------|
|  [Security & Auth Guard]            [REST API Router]               [Socket.io Event Bus]         |
|  - JWT Access (1h) + Refresh (7d)   - /api/v1/auth & /users         - work_order:created/assigned |
|  - TOTP 2FA & Backup Codes          - /api/v1/work-orders           - work_order:status_changed   |
|  - 5-Attempt Lockout (15m)          - /api/v1/dispatch & /routes    - technician:location (3s)    |
|  - 30-Min Idle Session Watchdog     - /api/v1/quotations & /amc     - payment:received & sos      |
|  - RBAC (7 Roles) + Tenant Scope    - /api/v1/shifts & /feedback    - system:alert (SLA Breach)   |
+=================================================+=================================================+
                                                  |
                                                  v
+===================================================================================================+
|                             TIER 3: CORE DOMAIN & AI SOLVER ENGINES                               |
|---------------------------------------------------------------------------------------------------|
|  1. AI Auto-Dispatch Solver (AutoDispatchEngine.ts)                                               |
|     -> Evaluates Hard Constraints (Duty Status, Capacity, Battery >=15%, Skill >=50%)             |
|     -> Composite Score = Distance (35%) + Skill Match (30%) + Capacity (20%) + Van Parts (15%)    |
|                                                                                                   |
|  2. Dhaka TSP Route Optimizer (routeOptimizer.ts + dhakaGeography.ts)                             |
|     -> Haversine x 1.35 Dhaka Road Curvature + Peak Traffic Multipliers (2.4x peak / 1.5x day)    |
|     -> Hotspot Zones (Gulshan, Mohakhali, Mirpur 10, Motijheel, Uttara) + Emergency Priority      |
|                                                                                                   |
|  3. Bangladesh Roster & Labor Law Engine      4. NBR 15% VAT & AMC Billing Engine                 |
|     -> Fri/Sat Weekend + Govt Holidays           -> Mushak 6.3 15% VAT Calculation & BIN          |
|     -> Ramadan Special Shifts & Iftar Window     -> Quote -> Work Order 1-Click Conversion        |
|     -> 1.5x Overtime Payroll Calculator          -> Daily 06:00 AM Cron for Recurring AMC Jobs    |
+=================================================+=================================================+
                                                  |
                         +------------------------+------------------------+
                         |                                                 |
                         v                                                 v
+=================================================+   +=============================================+
|     TIER 4: DATA & SPATIAL PERSISTENCE LAYER    |   |  TIER 5: BANGLADESH EXTERNAL INTEGRATIONS   |
|-------------------------------------------------|   |---------------------------------------------|
|  [PostgreSQL 16 + PostGIS 3.4 (Prisma ORM)]     |   |  [1. Greenweb BD Bulk SMS Gateway]          |
|  - 14 Normalized Multi-Tenant Tables            |   |  - Phone OTP Login & Password Reset         |
|  - Row-Level Isolation via tenantId Indexes     |   |  - Tech En-Route Tracking Link SMS          |
|  - Spatial Lat/Lng & Geofence Radius Queries    |   |  - Automated Bangla NPS Survey Link SMS     |
|                                                 |   |                                             |
|  [Redis 7 Cluster / Upstash]                    |   |  [2. bKash / Nagad / SSLCommerz Checkout]   |
|  - Live Technician GPS & Battery State Cache    |   |  - Tokenized Merchant Payment & Webhook     |
|  - Socket.io Multi-Node Pub/Sub Adapter         |   |                                             |
|  - OTP & Rate-Limit Counters (TTL 5m-15m)       |   |  [3. OpenStreetMap + Leaflet + S3/R2]       |
|                                                 |   |  - Dhaka Tile Rendering & Landmarks         |
|                                                 |   |  - Client Signatures & Proof-of-Work Photos |
+=================================================+   +=============================================+

```

## 2. Frontend Architecture & Component Hierarchy (`src/`)

Your frontend is designed as a **4-Portal Unified Single-Page Application (SPA)** where role-based views share a common design system, bilingual dictionary (`src/lib/i18n.ts`), and real-time WebSocket stream (`src/context/SocketContext.tsx`).

### 2.1 Application Boot & Provider Tree

```
main.tsx
 └── App.tsx (Top-Level Mode Switcher: Live FSM App | Architecture Blueprint | Technical Simulators)
      └── FSMFrontendDashboard.tsx
           └── ThemeProvider (Dark / Light Mode + Tenant Brand Color Tokens)
                └── ToastProvider (Global Notification Toasts)
                     └── NotificationProvider (In-App Alert Center & Sound Effects)
                          └── AuthProvider + useAuthStore (JWT, 2FA, 30m Idle Timer, RBAC)
                               └── SocketProvider (Socket.io Client + Resilient Local Simulation Bus)
                                    └── AuthGate.tsx
                                         ├── [Unauthenticated] -> Login | Register | ForgotPassword | TwoFactorAuth
                                         └── [Authenticated]   -> FSMLayout.tsx (19-Section Enterprise Workspace)

```

### 2.2 The 19 Workspace Modules Inside `FSMLayout.tsx`

| Module Group | Sidebar Section ID | Primary Components (`src/pages/` & `src/components/`) | State Store / Hook | 
| ----- | ----- | ----- | ----- | 
| **1. Core Dispatch & Command** | `dashboard` | `AnalyticsDashboard.tsx` (KPIs, SLA trends, technician utilization charts) | `useAnalytics.ts`, `useWorkOrders.ts` | 
| **2. Core Dispatch & Command** | `work-orders` | `WorkOrderKanban.tsx` + Split `LiveMapDispatcher.tsx` + `FSMCreateWorkOrderModal.tsx` | `useWorkOrdersStore` + `AutoDispatchEngine.ts` | 
| **3. Core Dispatch & Command** | `live-map` | `LiveMapDispatcher.tsx` (Dhaka GPS Command Radar, technician pins, geofences) | `useSocket.ts` (`technician:location`) | 
| **4. Core Dispatch & Command** | `schedule` | `ScheduleCalendar.tsx` (Gantt timeline, drag-and-drop technician slot assignment) | `useCalendar.ts`, `conflictDetection.ts` | 
| **5. Fleet & Route AI** | `technicians` | Fleet status cards, battery/signal telemetry, GPS locate & ping triggers | `useTechnicians.ts`, `useTelemetrySocket.ts` | 
| **6. Fleet & Route AI** | `routes` | `RoutePlanner.tsx`, `RouteOptimizationResult.tsx`, `DailyDispatch.tsx`, `RouteHistory.tsx` | `useRoutesStore` + `useRouteOptimizer.ts` | 
| **7. Fleet & Route AI** | `shifts` | `ShiftManagement.tsx`, `ShiftScheduler.tsx`, `AvailabilityDashboard.tsx`, `LeaveManagement.tsx`, `ShiftReport.tsx` | `useShiftsStore` + `useLeavesStore` | 
| **8. Commercial & AMC** | `customers` | `Customers.tsx`, `CustomerProfile.tsx` (Enterprise client directory & site history) | `useCustomers.ts`, `useCustomerProfile.ts` | 
| **9. Commercial & AMC** | `contracts` | `ContractList.tsx`, `ContractDetail.tsx`, `ContractForm.tsx`, `ContractRenewal.tsx` | `contracts` state (AMC & SLA auto-renewal) | 
| **10. Commercial & AMC** | `quotations` | `QuotationList.tsx`, `QuotationBuilder.tsx`, `QuotationView.tsx` (15% NBR VAT & PDF) | `useQuotations.ts` (`localStorage` + API) | 
| **11. Quality & Inventory** | `feedback` | `FeedbackDashboard.tsx`, `FeedbackForm.tsx`, `SurveyBuilder.tsx`, `NPSReport.tsx` | `useFeedbackStore` + `useNPS.ts` | 
| **12. Quality & Inventory** | `inventory` | `Inventory.tsx` (Warehouse stock, technician van stock, purchase orders, barcode scan) | `useInventory.ts`, `useVehicleInventory.ts` | 
| **13. Governance & Reports** | `reports` | `Reports.tsx`, `ReportBuilder.tsx`, `ScheduledReports.tsx` (NBR Mushak 6.3 & SLA exports) | `useReports.ts`, `pdfExport.ts`, `excelExport.ts` | 
| **14. Governance & Reports** | `users` | `UserManagement.tsx` (7-role RBAC matrix, tenant user provisioning) | `useUsers.ts`, `usePermissions.ts` | 
| **15. Governance & Reports** | `audit` | `AuditLog.tsx` (Security score, IP/device tracking, CSV/PDF compliance export) | `useAuditLog.ts` + `useAuditLogger.ts` | 
| **16. Comms & Config** | `email` | `EmailHub.tsx` (12 bilingual email/SMS templates, trigger logs) | `useEmailTemplates.ts`, `useEmailNotifications.ts` | 
| **17. Comms & Config** | `settings` | `NotificationPreferences.tsx`, `SecuritySettingsModal.tsx`, Greenweb & bKash config | `useAuth.ts` | 
| **18. External Portals** | `field-pwa` | `FieldTechMobileApp.tsx` (Mobile technician view, job check-in, photos, signature, bKash collect) | Shared `workOrders` + `socketService` | 
| **19. External Portals** | `customer-portal` | `CustomerTrackingModal.tsx` (Uber-style live technician tracker, ETA, bKash payment) | Shared `workOrders` + `technicians` | 

## 3. Core End-to-End System Data Flows

### Flow 1: Commercial Quotation to AI-Dispatched Work Order Lifecycle

```
[Sales / Engineer]
   │  1. Creates Quotation in QuotationBuilder (adds Chiller/Generator parts + labor)
   │  2. System calculates Subtotal -> Discount -> 15% NBR VAT -> Total BDT
   ▼
[Quotation Engine] ──(Greenweb SMS / Email)──> [Corporate Client Portal]
                                                  │  3. Client views PDF & signs digitally on-screen
                                                  ▼
[Quotation Status = APPROVED]
   │  4. Dispatcher clicks "Convert to Work Order" (handleConvertQuoteToWorkOrder)
   ▼
[Work Order Created (Status = PENDING)]
   │  5. Dispatcher clicks "AI Auto-Dispatch" (executeAutoDispatchEngine)
   │     ├── Hard Filter: DutyStatus == ONLINE, ActiveJobs < MaxCapacity, Battery >= 15%, SkillMatch >= 50%
   │     └── Weighted Score: 0.35*(Distance) + 0.30*(Skills) + 0.20*(Capacity) + 0.15*(Van Parts)
   ▼
[Work Order Status = ASSIGNED] ──(Socket.io: work_order:assigned)──> [FieldTechMobileApp (PWA)]

```

### Flow 2: Dhaka Traffic-Aware Route Optimization (TSP AI) & Live GPS Telemetry

```
[Dispatcher selects Technician + Unvisited Stops in RoutePlanner]
   │
   ▼
[routeOptimizer.ts -> nearestNeighborTSP()]
   ├── Step A: Calculates Haversine Distance x 1.35 (Dhaka road curvature factor)
   ├── Step B: Applies Time-of-Day Multiplier:
   │           • Peak (08:00–10:00 & 17:00–20:00): 2.4x
   │           • Daytime (11:00–16:00): 1.5x
   │           • Night (21:00–06:00): 1.0x
   ├── Step C: Checks proximity to DHAKA_TRAFFIC_ZONES (Gulshan 2, Mohakhali Flyover, Mirpur 10, Motijheel)
   └── Step D: Applies Priority Bonus (EMERGENCY: -15m cost, CRITICAL: -8m cost)
   │
   ▼
[Optimized Route Saved (Saves 2–3 hrs/day & Fuel BDT)]
   │  ├── Shared with Technician via WhatsApp / Greenweb SMS link
   │  └── Technician Mobile PWA emits 'technician:location' every 3 seconds
   ▼
[Socket.io Server (tenant:{id} room)]
   ├── Updates Redis Geo Cache & PostgreSQL Technician.latitude / longitude / batteryLevel
   └── Broadcasts live pin movement to Dispatcher's LiveMapDispatcher & CustomerTrackingModal

```

### Flow 3: On-Site Job Completion, bKash Checkout & Automated Bangla NPS Loop

```
[Field Technician at Client Site (FieldTechMobileApp)]
   │  1. Taps "Arrived / Start Job" -> Geo-tagged Check-In recorded (Status = IN_PROGRESS)
   │  2. Completes inspection checklist, uploads photos, captures Client Digital Signature
   │  3. Collects payment via bKash Merchant QR / Tokenized Checkout (or Cash)
   ▼
[PATCH /api/v1/work-orders/:id/status -> COMPLETED]
   ├── 1. Generates NBR 15% VAT Payment Receipt (PAID_BKASH)
   ├── 2. Emits Socket.io 'work_order:completed' & 'payment:received' (Triggers Celebration Overlay)
   └── 3. Fires Greenweb BD SMS Gateway to Customer's +8801XXXXXXXXX number:
          "প্রিয় গ্রাহক, আপনার সার্ভিস (#WO-9045) সম্পন্ন হয়েছে। আমাদের কাজের মান রেটিং দিন: https://fieldops.bd/feedback/..."
   ▼
[Customer Submits Bilingual FeedbackForm (0–10 NPS + 1–5 Stars)]
   └── Updates NPSReport.tsx (Promoters % - Detractors % = Net Promoter Score) & Technician Rating

```

## 4. Database Entity-Relationship Architecture (ERD)

Every table in the PostgreSQL + PostGIS database is scoped by `tenantId` (with composite B-Tree and GiST spatial indexes) so a single database can safely host dozens of enterprise clients, or be deployed as an isolated White-Label database per client:

```
                                   +--------------------+
                                   |       Tenant       |
                                   |--------------------|
                                   | PK id (UUID)       |
                                   |    name, domain    |
                                   |    nbrBinNumber    |
                                   |    whitelabelTheme |
                                   +---------+----------+
                                             | 1:N (All entities scoped by tenantId)
       +-------------------------------------+-------------------------------------+
       |                                     |                                     |
       v                                     v                                     v
+---------------+                     +---------------+                     +---------------+
|     User      | 1:1                 |   Customer    | 1:N                 | InventoryItem |
|---------------|--------+            |---------------|--------+            |---------------|
| PK id         |        |            | PK id         |        |            | PK id, sku    |
| FK tenantId   |        |            | FK tenantId   |        |            |    qtyInStock |
|    role (RBAC)|        |            |    phoneBd    |        |            +---------------+
|    2FA secret |        |            |    nbrBin     |        |
+-------+-------+        |            +-------+-------+        |
        | 1:N            v                    |                v
        |         +---------------+           |         +---------------+
        |         |  Technician   |           |         |     Site      |
        |         |---------------|           |         |---------------|
        |         | PK id         |           |         | PK id         |
        |         | FK userId     |           |         | FK customerId |
        |         |    skills[]   |           |         |    lat, lng   |
        |         |    lat, lng   |           |         |    landmark   |
        |         |    batteryPct |           |         +-------+-------+
        |         |    hourlyRate |           |                 |
        |         +-------+-------+           |                 |
        |                 |                   |                 |
        |    +------------+------------+      |    +------------+------------+
        |    | 1:N        | 1:N        | 1:N  |    | 1:N        | 1:N        | 1:N
        |    v            v            v      v    v            v            v
        | +-------+  +---------+  +-------------------+  +------------+  +-----------+
        | | Shift |  |RoutePlan|  |     WorkOrder     |  |  Contract  |  | Quotation |
        | |-------|  |---------|  |-------------------|  |   (AMC)    |  | (15% VAT) |
        | | date  |  | stops[] |  | PK id, woNumber   |  |------------|  |-----------|
        | | type  |  | savedKm |  | FK tenantId       |  | frequency  |  | sections  |
        | | 1.5xOT|  | savedMin|  | FK customerId     |  | nextDueDt  |  | vatAmtBDT |
        | +-------+  +---------+  | FK siteId         |  | slaMins    |  | totalBDT  |
        |                         | FK assignedTechId |  +------------+  +-----------+
        v                         | FK contractId     |
+---------------+                 |    status, slaDue |
|   AuditLog    |                 +---------+---------+
+---------------+                           |
                                     +------+------+
                                     | 1:1         | 1:1
                                     v             v
                             +-------------+ +------------+
                             | ProofOfWork | |  Feedback  |
                             |-------------| |   (NPS)    |
                             | signatureUrl| |------------|
                             | photoUrls[] | | npsScore   |
                             | checkinGeo  | | commentBn  |
                             +-------------+ +------------+

```

## 5. Pragmatic Deployment Topology (How to Host & Scale)

Your codebase includes an enterprise Kubernetes/Kafka/TimescaleDB blueprint (`blueprintData.ts`) for 100,000+ technicians, **plus** a lightweight Express + Socket.io + Vite server (`server.ts`). To maximize profit as you start selling in Bangladesh and on global marketplaces, follow this **2-Stage Deployment Strategy**:

| Architecture Layer | Stage 1: Fast Commercial Launch (1–500 Technicians) | Stage 2: National Enterprise Scale (1,000–100,000+ Technicians) | 
| ----- | ----- | ----- | 
| **Application Server** | Single Node.js / Bun container (`server.ts` Express + Socket.io) on **Railway / Render / DigitalOcean Droplet (\$6–$12/mo)** | Auto-scaling **AWS EKS / GCP GKE** Kubernetes pods behind **Cloudflare WAF + Kong API Gateway** | 
| **Primary Database** | **Supabase** or **Neon.tech** Managed PostgreSQL 16 + PostGIS (**Free Tier → \$19/mo**) using Prisma ORM | **AWS Aurora PostgreSQL Serverless v2** with Read Replicas + **TimescaleDB** hypertables for GPS history | 
| **Real-Time & Geo Cache** | In-memory Socket.io rooms (`tenant:{id}`) or **Upstash Redis Free Tier** | **Redis 7 Cluster** (`GEORADIUS` spatial cache + Socket.io Redis Adapter) + **Apache Kafka** stream | 
| **File & Signature Storage** | **Cloudflare R2** or **Supabase Storage** (0 egress fee for Proof-of-Work photos & PDF quotes) | **AWS S3** with CloudFront signed URLs & 7-year NBR compliance retention | 
| **SMS & Payment Gateways** | **Greenweb BD SMS API** (`http://api.greenweb.com.bd/api.php`) + **bKash Tokenized Checkout** | Dedicated Masking SMS aggregator (Grameenphone/Robi direct SMPP) + SSLCommerz / bKash Enterprise IPN | 
| **Monthly Infra Cost** | **\$0 – $20 / month** (Ideal for your first 5–10 White-Label clients) | **\$800 – $3,500+ / month** (Funded by large enterprise AMC contracts) | 

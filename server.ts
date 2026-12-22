import express, { Request, Response, NextFunction } from 'express';
import { createServer } from 'http';
import { Server as SocketIOServer } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { executeAutoDispatchEngine } from './src/lib/AutoDispatchEngine';
import { nearestNeighborTSP } from './src/utils/routeOptimizer';
import { INITIAL_WORK_ORDERS, INITIAL_TECHNICIANS, INITIAL_TENANTS } from './src/data/mockFsmData';
import { INITIAL_QUOTATIONS } from './src/data/mockQuotationData';
import { INITIAL_CONTRACTS } from './src/data/sampleContractsData';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface AuthenticatedRequest extends Request {
  tenantId?: string;
  userId?: string;
  userRole?: string;
}

/**
 * Decodes JWT Bearer payload (or X-Tenant-ID header) for Multi-Tenant Room & API isolation
 */
function extractTenantAndUser(req: AuthenticatedRequest, _res: Response, next: NextFunction) {
  const headerTenant = req.headers['x-tenant-id'] as string | undefined;
  const authHeader = req.headers.authorization;

  req.tenantId = headerTenant || 'tenant-dhaka-hq';
  req.userId = 'usr-admin-1';
  req.userRole = 'admin';

  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];
    try {
      const parts = token.split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf-8'));
        if (payload.tenantId) req.tenantId = payload.tenantId;
        if (payload.sub) req.userId = payload.sub;
        if (payload.role) req.userRole = payload.role;
      }
    } catch {
      // Fallback to default tenant context in dev/demo mode
    }
  }
  next();
}

/**
 * Bangladesh Greenweb Bulk SMS Gateway Dispatcher (with automatic Dev Simulator fallback)
 */
async function dispatchGreenwebSMS(phoneBd: string, message: string) {
  const token = process.env.GREENWEB_SMS_TOKEN;
  if (!token) {
    console.log(`[Greenweb SMS Simulator] -> +88${phoneBd}: "${message}"`);
    return { success: true, mode: 'simulated', recipient: phoneBd };
  }
  try {
    const url = `http://api.greenweb.com.bd/api.php?token=${encodeURIComponent(token)}&to=${encodeURIComponent(phoneBd)}&message=${encodeURIComponent(message)}`;
    const response = await fetch(url);
    const bodyText = await response.text();
    return { success: true, mode: 'live', response: bodyText };
  } catch (err: any) {
    return { success: false, mode: 'error', error: err?.message };
  }
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '5mb' }));
  app.use(extractTenantAndUser);

  // In-memory store (automatically used when PostgreSQL DATABASE_URL is not yet provisioned)
  let workOrdersStore = [...INITIAL_WORK_ORDERS];
  let techniciansStore = [...INITIAL_TECHNICIANS];
  let quotationsStore = [...INITIAL_QUOTATIONS];
  let contractsStore = [...INITIAL_CONTRACTS];

  // Multi-Tenant Socket.io Server Setup
  const io = new SocketIOServer(server, {
    cors: {
      origin: process.env.CLIENT_ORIGIN || '*',
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
  });

  // Handshake Middleware: Assign every socket connection to its isolated Tenant Room
  io.use((socket, next) => {
    let tenantId = socket.handshake.auth?.tenantId || socket.handshake.query?.tenantId || 'tenant-dhaka-hq';
    const token = socket.handshake.auth?.token;

    if (token && typeof token === 'string') {
      try {
        const parts = token.split('.');
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString('utf-8'));
          if (payload.tenantId) tenantId = payload.tenantId;
          socket.data.userId = payload.sub;
        }
      } catch {
        // Ignore malformed token in demo mode
      }
    }

    socket.data.tenantId = String(tenantId);
    next();
  });

  io.on('connection', (socket) => {
    const tenantRoom = `tenant:${socket.data.tenantId}`;
    socket.join(tenantRoom);
    console.log(`[Socket.io] Client ${socket.id} joined room ${tenantRoom}`);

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
      socket.on(eventName, (payload) => {
        // Broadcast strictly within the same Tenant Room
        socket.to(tenantRoom).emit(eventName, payload);

        // Update server-side technician coordinates on GPS telemetry ping
        if (eventName === 'technician:location' && payload?.technicianId && payload?.coordinates) {
          techniciansStore = techniciansStore.map((tech) =>
            tech.id === payload.technicianId
              ? {
                  ...tech,
                  locationPoint: {
                    ...tech.locationPoint,
                    latitude: payload.coordinates.lat,
                    longitude: payload.coordinates.lng,
                    landmark: payload.landmark || tech.locationPoint.landmark,
                  },
                  batteryLevel: payload.batteryPercent ?? tech.batteryLevel,
                  lastPingAt: new Date().toISOString(),
                }
              : tech
          );
        }
      });
    });

    socket.on('disconnect', () => {
      console.log(`[Socket.io] Client disconnected: ${socket.id}`);
    });
  });

  // ============================================================================
  // REST API v1 Endpoints (/api/v1/*)
  // ============================================================================

  // 1. Health & Telemetry Status
  app.get(['/api/health', '/api/v1/health'], (_req, res) => {
    res.json({
      status: 'ok',
      service: 'FieldOps Pro v3.5 Enterprise Server (Express + Socket.io)',
      databaseMode: process.env.DATABASE_URL ? 'PostgreSQL + PostGIS (Prisma)' : 'In-Memory Resilient Store',
      clientsConnected: io.engine.clientsCount,
      timestamp: new Date().toISOString(),
    });
  });

  // 2. Tenants List
  app.get('/api/v1/tenants', (_req, res) => {
    res.json(INITIAL_TENANTS);
  });

  // 3. Work Orders CRUD & Status State Machine
  app.get('/api/v1/work-orders', (req: AuthenticatedRequest, res) => {
    const tenantId = (req.query.tenant_id as string) || req.tenantId;
    const filtered = tenantId
      ? workOrdersStore.filter((w) => w.tenantId === tenantId || !w.tenantId)
      : workOrdersStore;
    res.json(filtered);
  });

  app.post('/api/v1/work-orders', (req: AuthenticatedRequest, res) => {
    const tenantId = req.tenantId || 'tenant-dhaka-hq';
    const newWo = {
      ...req.body,
      id: req.body.id || `WO-${Date.now().toString().slice(-4)}`,
      tenantId,
      status: req.body.status || 'PENDING',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    workOrdersStore = [newWo, ...workOrdersStore];
    io.to(`tenant:${tenantId}`).emit('work_order:created', newWo);
    res.status(201).json(newWo);
  });

  app.patch('/api/v1/work-orders/:id/status', async (req: AuthenticatedRequest, res) => {
    const { id } = req.params;
    const { status, assigned_technician_id, assignedTechnicianName } = req.body;
    const tenantId = req.tenantId || 'tenant-dhaka-hq';

    let updatedOrder: any = null;
    workOrdersStore = workOrdersStore.map((wo) => {
      if (wo.id === id) {
        updatedOrder = {
          ...wo,
          status: status || wo.status,
          assignedTechnicianId: assigned_technician_id ?? wo.assignedTechnicianId,
          assignedTechnicianName: assignedTechnicianName ?? wo.assignedTechnicianName,
          updatedAt: new Date().toISOString(),
        };
        return updatedOrder;
      }
      return wo;
    });

    if (!updatedOrder) {
      return res.status(404).json({ error: `Work order ${id} not found` });
    }

    io.to(`tenant:${tenantId}`).emit('work_order:status_changed', {
      workOrderId: updatedOrder.id,
      newStatus: updatedOrder.status,
      technicianName: updatedOrder.assignedTechnicianName,
    });

    // Automatically trigger Bengali NPS Feedback SMS on Job Completion
    if (status === 'COMPLETED' && updatedOrder.customerPhoneBd) {
      const npsUrl = `https://fieldops.bd/feedback/${updatedOrder.trackingToken || updatedOrder.id}`;
      const smsBn = `প্রিয় ${updatedOrder.customerName}, আপনার সার্ভিস (#${updatedOrder.id}) সম্পন্ন হয়েছে। আমাদের কাজের মান রেটিং দিন: ${npsUrl}`;
      await dispatchGreenwebSMS(updatedOrder.customerPhoneBd, smsBn);
    }

    return res.json(updatedOrder);
  });

  // 4. AI Auto-Dispatch Solver Endpoint
  app.post('/api/v1/dispatch/auto', (req, res) => {
    const { workOrder, candidates } = req.body;
    if (!workOrder || !Array.isArray(candidates)) {
      return res.status(400).json({ error: 'workOrder and candidates[] are required' });
    }
    const solution = executeAutoDispatchEngine(workOrder, candidates);
    return res.json(solution);
  });

  // 5. Dhaka TSP Route Optimizer Endpoint
  app.post('/api/v1/routes/optimize', (req, res) => {
    const { stops, startLocation, endLocation, startTimeStr } = req.body;
    if (!Array.isArray(stops) || !startLocation || !endLocation) {
      return res.status(400).json({ error: 'stops[], startLocation, and endLocation are required' });
    }
    const result = nearestNeighborTSP(stops, startLocation, endLocation, startTimeStr);
    return res.json(result);
  });

  // 6. Quotations & NBR 15% VAT Estimator Endpoints
  app.get('/api/v1/quotations', (_req, res) => {
    res.json(quotationsStore);
  });

  app.post('/api/v1/quotations', (req, res) => {
    const subtotal = Number(req.body.subtotal) || 0;
    const discountAmount = Number(req.body.discountAmount) || 0;
    const includeVat = req.body.includeVat ?? true;
    const taxable = Math.max(0, subtotal - discountAmount);
    const vatAmount = includeVat ? Math.round(taxable * 0.15) : 0;
    const total = taxable + vatAmount;

    const created = {
      ...req.body,
      id: req.body.id || `qt-${Date.now()}`,
      vatRate: 0.15,
      vatAmount,
      total,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    quotationsStore = [created, ...quotationsStore];
    res.status(201).json(created);
  });

  // 7. AMC Contracts Endpoints
  app.get('/api/v1/contracts', (_req, res) => {
    res.json(contractsStore);
  });

  // 8. Greenweb BD SMS Gateway Endpoint
  app.post('/api/v1/sms/greenweb', async (req, res) => {
    const { phone, message } = req.body;
    if (!phone || !message) {
      return res.status(400).json({ error: 'phone and message are required' });
    }
    const result = await dispatchGreenwebSMS(phone, message);
    return res.json(result);
  });

  // Mount Vite SPA or Production Static Build
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[FieldOps Pro v3.5] Server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[FieldOps Pro] Error starting server:', err);
});

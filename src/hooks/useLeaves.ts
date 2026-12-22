import { useCallback } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { Leave, LeaveBalance } from '../types/shifts';
import { INITIAL_LEAVES, MOCK_LEAVE_BALANCES } from '../data/mockShiftData';

interface LeavesState {
  leaves: Leave[];
  leaveBalances: Record<string, LeaveBalance>;
  setLeaves: (updater: Leave[] | ((prev: Leave[]) => Leave[])) => void;
  setLeaveBalances: (
    updater:
      | Record<string, LeaveBalance>
      | ((prev: Record<string, LeaveBalance>) => Record<string, LeaveBalance>)
  ) => void;
}

export const useLeavesStore = create<LeavesState>()(
  persist(
    (set) => ({
      leaves: INITIAL_LEAVES,
      leaveBalances: MOCK_LEAVE_BALANCES,
      setLeaves: (updater) =>
        set((state) => ({
          leaves: typeof updater === 'function' ? updater(state.leaves) : updater,
        })),
      setLeaveBalances: (updater) =>
        set((state) => ({
          leaveBalances:
            typeof updater === 'function' ? updater(state.leaveBalances) : updater,
        })),
    }),
    {
      name: 'fieldops_leaves_store_v1',
      storage: createJSONStorage(() => localStorage),
    }
  )
);

export function useLeaves() {
  const { leaves, leaveBalances, setLeaves, setLeaveBalances } = useLeavesStore();

  const requestLeave = useCallback(
    async (data: Omit<Leave, 'id' | 'status' | 'requestedAt'>): Promise<Leave> => {
      const newLeave: Leave = {
        ...data,
        id: `lv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        status: 'pending',
        requestedAt: new Date().toISOString(),
      };
      setLeaves((prev) => [newLeave, ...prev]);
      return newLeave;
    },
    [setLeaves]
  );

  const approveLeave = useCallback(
    async (id: string, approvedBy = 'Operations Lead'): Promise<Leave> => {
      let updated: Leave | null = null;
      setLeaves((prev) =>
        prev.map((l) => {
          if (l.id === id) {
            updated = { ...l, status: 'approved', approvedBy };
            return updated;
          }
          return l;
        })
      );

      if (updated) {
        const leave = updated as Leave;
        setLeaveBalances((prev) => {
          const bal = prev[leave.technicianId];
          if (!bal) return prev;
          const updatedBal = { ...bal };
          if (leave.type === 'casual') {
            updatedBal.casualRemaining = Math.max(0, updatedBal.casualRemaining - 1);
          } else if (leave.type === 'sick') {
            updatedBal.sickRemaining = Math.max(0, updatedBal.sickRemaining - 1);
          } else if (leave.type === 'annual') {
            updatedBal.annualRemaining = Math.max(0, updatedBal.annualRemaining - 1);
          }
          return { ...prev, [leave.technicianId]: updatedBal };
        });
        return updated;
      }
      throw new Error(`Leave ${id} not found`);
    },
    [setLeaves, setLeaveBalances]
  );

  const rejectLeave = useCallback(
    async (id: string, reason?: string): Promise<Leave> => {
      let updated: Leave | null = null;
      setLeaves((prev) =>
        prev.map((l) => {
          if (l.id === id) {
            updated = { ...l, status: 'rejected', rejectionReason: reason || 'Operation constraint' };
            return updated;
          }
          return l;
        })
      );
      if (updated) return updated;
      throw new Error(`Leave ${id} not found`);
    },
    [setLeaves]
  );

  return {
    leaves,
    requestLeave,
    approveLeave,
    rejectLeave,
    leaveBalances,
  };
}

import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { User, UserRole } from '@/lib/familyos';
import { getHouseholdSession, getHouseholdRoster, signOut } from '@/lib/householdAuth';
import { registerForPush } from '@/lib/push';
import { type HermesModelTier } from '@/lib/hermesModels';

interface AppContextType {
  sidebarOpen: boolean;
  toggleSidebar: () => void;
  currentUser: User | null;
  currentRole: UserRole | null;
  householdMembers: User[];
  householdId: string | null;
  subscriptionStatus: string | null;
  bypassBilling: boolean;
  voiceUnlocked: boolean;
  hermesModelTier: HermesModelTier;
  logout: () => void;
  setCurrentUser: (user: User | null) => void;
}

const defaultAppContext: AppContextType = {
  sidebarOpen: false,
  toggleSidebar: () => {},
  currentUser: null,
  currentRole: null,
  householdMembers: [],
  householdId: null,
  subscriptionStatus: null,
  bypassBilling: false,
  voiceUnlocked: false,
  hermesModelTier: 'haiku',
  logout: () => {},
  setCurrentUser: () => {},
};

const AppContext = createContext<AppContextType>(defaultAppContext);

export const useAppContext = () => useContext(AppContext);

export const AppProvider: React.FC<{ children: React.ReactNode; onLogout?: () => void }> = ({ children, onLogout }) => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [currentUser, setCurrentUserState] = useState<User | null>(null);
  const [currentRole, setCurrentRoleState] = useState<UserRole | null>(null);
  const [householdMembers, setHouseholdMembers] = useState<User[]>([]);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [subscriptionStatus, setSubscriptionStatus] = useState<string | null>(null);
  const [bypassBilling, setBypassBilling] = useState(false);
  const [voiceUnlocked, setVoiceUnlocked] = useState(false);
  const [hermesModelTier, setHermesModelTier] = useState<HermesModelTier>('haiku');

  useEffect(() => {
    const loadUserAndHousehold = async () => {
      const session = await getHouseholdSession();
      if (!session) {
        setCurrentUserState(null);
        setCurrentRoleState(null);
        setHouseholdMembers([]);
        setHouseholdId(null);
        setSubscriptionStatus(null);
        setBypassBilling(false);
        setVoiceUnlocked(false);
        setHermesModelTier('haiku');
        return;
      }

      const user: User = {
        id: session.member.id,
        name: session.member.name,
        email: session.member.email ?? '',
        role: session.member.role as User['role'],
        color: session.member.color as User['color'],
        canControlDevices: session.member.canControlDevices,
      };
      setCurrentUserState(user);
      setCurrentRoleState(session.member.role as UserRole);
      setHouseholdId(session.householdId);
      // Native Android: register this device for FCM pushes now that the
      // household session is resolved (fire-and-forget; no-op on web builds).
      void registerForPush(session.member.id);
      setSubscriptionStatus(session.subscriptionStatus);
      setBypassBilling(session.bypassBilling);
      setVoiceUnlocked(session.voiceUnlocked);
      setHermesModelTier(session.hermesModelTier);

      const roster = await getHouseholdRoster(session.householdId);
      const users: User[] = roster.map(m => ({
        id: m.id,
        name: m.name,
        email: m.email ?? '',
        role: m.role as User['role'],
        color: m.color as User['color'],
        canControlDevices: m.canControlDevices,
      }));
      setHouseholdMembers(users);
    };

    void loadUserAndHousehold();
  }, []);

  const toggleSidebar = () => {
    setSidebarOpen(prev => !prev);
  };

  const logout = useCallback(() => {
    signOut().catch(() => console.warn('Could not complete household sign-out.'));
    setCurrentUserState(null);
    setCurrentRoleState(null);
    setHouseholdMembers([]);
    setHouseholdId(null);
    setSubscriptionStatus(null);
    setBypassBilling(false);
    setVoiceUnlocked(false);
    setHermesModelTier('haiku');
    if (onLogout) onLogout();
  }, [onLogout]);

  const setCurrentUser = useCallback((user: User | null) => {
    setCurrentUserState(user);
    if (user) {
      setCurrentRoleState(user.role);
    } else {
      setCurrentRoleState(null);
    }
  }, []);

  return (
    <AppContext.Provider
      value={{
        sidebarOpen,
        toggleSidebar,
        currentUser,
        currentRole,
        householdMembers,
        householdId,
        subscriptionStatus,
        bypassBilling,
        voiceUnlocked,
        hermesModelTier,
        logout,
        setCurrentUser,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

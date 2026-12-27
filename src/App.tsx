import { lazy, Suspense, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  CalendarCheck,
  Menu,
  Plus,
  Search,
  Settings,
  UploadCloud,
  Users,
  X,
} from "lucide-react";
import LeadFormDialog from "./components/LeadFormDialog";
import { PHOTO_CAPTURE_ENABLED } from "./domain/shared/constants";
import { useSession } from "./hooks/useSession";
import { supabase } from "./infrastructure/supabase/client";
import Auth from "./pages/Auth";
import { ToastProvider } from "./components/StatusToast";
import { AnimatedDock } from "./components/AnimatedDock";

const Dashboard = lazy(() => import("./pages/Dashboard"));
const Import = lazy(() => import("./pages/Import"));
const Captures = lazy(() => import("./pages/Captures"));
const LeadsCRM = lazy(() => import("./pages/LeadsCRM"));
const LeadDetail = lazy(() => import("./pages/LeadDetail"));
const PlanAttaque = lazy(() => import("./pages/PlanAttaque"));
const SettingsPage = lazy(() => import("./pages/Settings"));

const navGroups = [
  {
    label: "Navigation",
    items: [
      { to: "/", label: "Aujourd'hui", icon: CalendarCheck },
      { to: "/leads", label: "Leads", icon: Users },
      ...(PHOTO_CAPTURE_ENABLED ? [{ to: "/captures", label: "Captures", icon: Camera }] : []),
      { to: "/plan", label: "Plan d'appel", icon: ClipboardList },
    ],
  },
  {
    label: "Outils",
    items: [
      { to: "/import", label: "Importer", icon: UploadCloud },
      { to: "/settings", label: "Réglages", icon: Settings },
    ],
  },
];

const routeMeta = [
  { match: /^\/$/, title: "Aujourd'hui · Scovi", description: "Relances, réponses et leads à démarrer." },
  { match: /^\/captures/, title: "Captures terrain · Scovi", description: "Retrouvez les photos terrain et leur statut de traitement." },
  { match: /^\/leads\/[^/]+/, title: "Détail du lead · Scovi", description: "Consultez l'enrichissement, les scores et les actions d'un lead." },
  { match: /^\/leads/, title: "CRM Leads · Scovi", description: "Triez, filtrez et activez vos leads." },
  { match: /^\/plan/, title: "Plan d'appel · Scovi", description: "Exécutez le plan d'appel priorisé du jour." },
  { match: /^\/import/, title: "Importer · Scovi", description: "Importez des leads par CSV ou depuis l'annuaire." },
  { match: /^\/settings/, title: "Réglages · Scovi", description: "Configurez les intégrations CRM et les webhooks Scovi." },
];

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[image:var(--gradient-ember)] font-display text-lg font-bold text-[oklch(var(--ember-foreground))] shadow-[var(--shadow-ember)]">
        S
      </span>
      {!compact && (
        <span className="min-w-0">
          <span className="block font-display text-base font-semibold tracking-tight">Scovi</span>
          <span className="block text-[11px] text-muted">Prospection KarayCRM</span>
        </span>
      )}
    </div>
  );
}

function Sidebar({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  return (
    <div className="flex h-full flex-col bg-sidebar">
      <div className="flex h-16 items-center border-b border-sidebar-border px-4">
        <Brand compact={collapsed} />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-5">
        {navGroups.map((group) => (
          <div key={group.label} className="mb-6">
            {!collapsed && <div className="mb-2 px-3 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">{group.label}</div>}
            <nav className="space-y-1" aria-label={group.label}>
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  onClick={onNavigate}
                  title={collapsed ? item.label : undefined}
                  className={({ isActive }) =>
                    `relative flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-semibold transition-colors ${
                      isActive
                        ? "bg-sidebar-accent text-foreground before:absolute before:-left-3 before:h-6 before:w-0.5 before:bg-ember"
                        : "text-muted hover:bg-accent hover:text-foreground"
                    } ${collapsed ? "justify-center px-0" : ""}`
                  }
                >
                  <item.icon size={18} className="shrink-0" aria-hidden="true" />
                  {!collapsed && <span>{item.label}</span>}
                </NavLink>
              ))}
            </nav>
          </div>
        ))}
      </div>
      <button onClick={() => supabase.auth.signOut()} className="m-3 min-h-11 rounded-md text-xs font-semibold text-muted transition-colors hover:bg-accent hover:text-foreground">
        {collapsed ? "↪" : "Déconnexion"}
      </button>
    </div>
  );
}

function AppLayout({ userEmail }: { userEmail: string }) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const meta = routeMeta.find((entry) => entry.match.test(location.pathname)) ?? routeMeta[0];
    document.title = meta.title;
    document.querySelector('meta[name="description"]')?.setAttribute("content", meta.description);
    setMobileOpen(false);
  }, [location.pathname]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className={`fixed inset-y-0 left-0 z-40 hidden border-r border-sidebar-border transition-[width] duration-200 md:block ${collapsed ? "w-14" : "w-60"}`}>
        <Sidebar collapsed={collapsed} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <button className="absolute inset-0 bg-background/80 backdrop-blur-sm" onClick={() => setMobileOpen(false)} aria-label="Fermer la navigation" />
          <aside className="absolute inset-y-0 left-0 w-[min(20rem,88vw)] border-r border-sidebar-border shadow-2xl">
            <button onClick={() => setMobileOpen(false)} className="absolute right-3 top-3 z-10 grid h-11 w-11 place-items-center rounded-md text-muted hover:bg-accent hover:text-foreground" aria-label="Fermer">
              <X size={20} />
            </button>
            <Sidebar collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className={`transition-[padding] duration-200 ${collapsed ? "md:pl-14" : "md:pl-60"}`}>
          <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-background/90 px-3 backdrop-blur-xl md:h-16 md:px-6">
            <button onClick={() => setMobileOpen(true)} className="grid h-11 w-11 place-items-center rounded-md text-muted hover:bg-accent hover:text-foreground md:hidden" aria-label="Ouvrir la navigation">
              <Menu size={20} />
            </button>
            {location.pathname !== "/" && (
              <button onClick={() => navigate(-1)} className="grid h-11 w-11 place-items-center rounded-md text-muted hover:bg-accent hover:text-foreground md:hidden" aria-label="Retour">
                <ArrowLeft size={20} />
              </button>
            )}
            <button onClick={() => setCollapsed((value) => !value)} className="hidden h-9 w-9 place-items-center rounded-md text-muted hover:bg-accent hover:text-foreground md:grid" aria-label={collapsed ? "Déplier la barre latérale" : "Réduire la barre latérale"}>
              {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
            </button>
            <form
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                navigate(`/leads?q=${encodeURIComponent(search.trim())}`);
              }}
              className="relative ml-auto w-full max-w-sm"
            >
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Rechercher un lead" placeholder="Rechercher un lead" className="snap-input pl-9 pr-3 text-base sm:text-sm" />
            </form>
            <div className="hidden shrink-0 md:block">
              <button type="button" onClick={() => setCreating(true)} className="snap-button"><Plus size={16} />Nouveau lead</button>
            </div>
            <span className="hidden h-8 w-8 shrink-0 place-items-center rounded-full md:grid bg-secondary font-display text-xs font-bold uppercase text-ember" aria-label="Profil utilisateur">
              {userEmail.slice(0, 2)}
            </span>
          </header>

          <main className="mx-auto min-h-[calc(100vh-4rem)] max-w-7xl px-4 py-5 pb-24 sm:px-6 md:py-8 md:pb-14 lg:px-8">
            <Suspense
              fallback={
                <div className="snap-panel p-6 text-muted" role="status" aria-live="polite">
                  Chargement de la page
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/import" element={<Import />} />
                {PHOTO_CAPTURE_ENABLED && <Route path="/captures" element={<Captures />} />}
                <Route path="/leads" element={<LeadsCRM />} />
                <Route path="/leads/:id" element={<LeadDetail />} />
                <Route path="/plan" element={<PlanAttaque />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </main>
      </div>

      <AnimatedDock
        items={[
          { to: "/", label: "Aujourd'hui", icon: <CalendarCheck size={20} aria-hidden="true" /> },
          { to: "/leads", label: "Leads", icon: <Users size={20} aria-hidden="true" /> },
          { label: "Nouveau lead", onClick: () => setCreating(true) },
          { to: "/plan", label: "Plan", icon: <ClipboardList size={20} aria-hidden="true" /> },
          { to: "/import", label: "Importer", icon: <UploadCloud size={20} aria-hidden="true" /> },
        ]}
      />
      {creating && <LeadFormDialog onClose={() => setCreating(false)} onSaved={(id) => navigate(`/leads/${id}`)} />}
    </div>
  );
}

export default function App() {
  const e2eAuth = import.meta.env.VITE_E2E_AUTH === "true";
  const skipAuth = e2eAuth;
  const { session, loading } = useSession();

  if (!skipAuth && loading) return <div className="grid min-h-screen place-items-center bg-background text-muted">Chargement</div>;
  if (!skipAuth && !session) return <Auth />;

  return (
    <ToastProvider>
      <AppLayout userEmail={session?.user.email ?? "SC"} />
    </ToastProvider>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState, type ComponentProps } from "react";
import Link from "next/link";
import Button from "../../components/ui/Button";
import Card from "../../components/ui/Card";
import { useI18n } from "../../lib/i18n/provider";

type AdminSession = {
  actor: string;
  role: "viewer" | "editor" | "admin";
  capabilities: string[];
};

type DashboardReport = {
  id: string;
  kind: "feedback" | "issue";
  message: string;
  pagePath: string | null;
  locale: string | null;
  userAgent: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
};

type DashboardIncident = {
  id: string;
  source: "server" | "client";
  event: string;
  message: string;
  pagePath: string | null;
  userAgent: string | null;
  createdAt: string;
  context: Record<string, unknown>;
};

type DashboardPayload = {
  summary: {
    feedbackCount: number;
    issueCount: number;
    incidentCount: number;
    latestReportAt: string | null;
    latestIncidentAt: string | null;
  };
  feedback: DashboardReport[];
  issues: DashboardReport[];
  incidents: DashboardIncident[];
};

type FormSubmitEvent = Parameters<NonNullable<ComponentProps<"form">["onSubmit"]>>[0];

function toLocaleTag(locale: "en" | "pt") {
  return locale === "pt" ? "pt-BR" : "en-US";
}

function JsonDetails({
  label,
  value,
}: {
  label: string;
  value: Record<string, unknown>;
}) {
  if (Object.keys(value).length === 0) return null;

  return (
    <details className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
      <summary className="cursor-pointer text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
        {label}
      </summary>
      <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-words text-xs text-slate-700">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

export default function AdminDashboardPage() {
  const { locale, t } = useI18n();
  const [session, setSession] = useState<AdminSession | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [authToken, setAuthToken] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthSubmitting, setIsAuthSubmitting] = useState(false);
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);

  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat(toLocaleTag(locale), {
        dateStyle: "medium",
        timeStyle: "short",
      }),
    [locale]
  );

  const roleLabel = useMemo<Record<AdminSession["role"], string>>(
    () => ({
      viewer: t("add.role.viewer"),
      editor: t("add.role.editor"),
      admin: t("add.role.admin"),
    }),
    [t]
  );

  const loadDashboard = useCallback(async () => {
    setIsLoadingDashboard(true);
    setDashboardError(null);

    try {
      const response = await fetch("/api/admin/reports", { cache: "no-store" });
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        setSession(null);
        setDashboard(null);
        setDashboardError(t("admin.error.loginRequired"));
        return;
      }

      if (!response.ok) {
        throw new Error(t("admin.error.loadFailed"));
      }

      const payload = (await response.json()) as DashboardPayload;
      setDashboard(payload);
    } catch {
      setDashboardError(t("admin.error.loadFailed"));
    } finally {
      setIsLoadingDashboard(false);
    }
  }, [t]);

  useEffect(() => {
    let active = true;

    async function bootstrapSession() {
      setIsCheckingSession(true);
      setAuthError(null);
      try {
        const response = await fetch("/api/admin/session", { cache: "no-store" });
        if (!active) return;

        if (!response.ok) {
          setSession(null);
          setDashboard(null);
          return;
        }

        const payload = (await response.json()) as { session?: AdminSession };
        setSession(payload.session ?? null);
      } catch {
        if (!active) return;
        setSession(null);
        setDashboard(null);
      } finally {
        if (active) {
          setIsCheckingSession(false);
        }
      }
    }

    void bootstrapSession();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!session) return;
    void loadDashboard();
  }, [loadDashboard, session]);

  async function handleLogin(event: FormSubmitEvent) {
    event.preventDefault();
    setAuthError(null);

    if (!authToken.trim()) {
      setAuthError(t("admin.error.tokenRequired"));
      return;
    }

    setIsAuthSubmitting(true);
    try {
      const response = await fetch("/api/admin/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ token: authToken }),
      });

      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; error?: string; session?: AdminSession }
        | null;

      if (!response.ok || !payload?.ok || !payload.session) {
        setAuthError(payload?.error ?? t("admin.error.authFailed"));
        return;
      }

      setSession(payload.session);
      setAuthToken("");
      setDashboardError(null);
    } catch {
      setAuthError(t("admin.error.authFailed"));
    } finally {
      setIsAuthSubmitting(false);
    }
  }

  async function handleLogout() {
    try {
      await fetch("/api/admin/session", { method: "DELETE" });
    } finally {
      setSession(null);
      setDashboard(null);
      setAuthError(null);
      setDashboardError(null);
    }
  }

  function formatDate(value: string | null) {
    if (!value) return t("admin.empty.none");
    return formatter.format(new Date(value));
  }

  return (
    <main
      id="main-content"
      className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#dbeafe_30%,_#e0f2fe_55%,_#fef3c7_100%)] px-6 py-12 text-slate-900"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.35em] text-sky-600">
                {t("admin.badge")}
              </p>
              <h1 className="mt-3 text-display font-display text-slate-900">
                {t("admin.title")}
              </h1>
              <p className="mt-3 max-w-2xl text-body text-slate-600">{t("admin.subtitle")}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/studio" className="inline-flex">
                <Button variant="secondary">{t("admin.openBuilder")}</Button>
              </Link>
              {session ? (
                <Button variant="ghost" onClick={handleLogout}>
                  {t("admin.logout")}
                </Button>
              ) : null}
            </div>
          </div>
        </Card>

        {isCheckingSession ? (
          <Card>
            <p className="text-sm text-slate-600">{t("admin.loadingSession")}</p>
          </Card>
        ) : !session ? (
          <Card className="mx-auto w-full max-w-xl">
            <h2 className="text-title text-slate-900">{t("admin.login.title")}</h2>
            <p className="mt-2 text-body text-slate-600">{t("admin.login.subtitle")}</p>

            <form className="mt-6 grid gap-4" onSubmit={handleLogin}>
              <label className="grid gap-2">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("admin.login.tokenLabel")}
                </span>
                <input
                  value={authToken}
                  onChange={(event) => setAuthToken(event.target.value)}
                  placeholder={t("admin.login.tokenPlaceholder")}
                  className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-900 outline-none transition focus:border-slate-400"
                  autoComplete="off"
                />
              </label>

              {authError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                  {authError}
                </div>
              ) : null}

              <div className="flex justify-end">
                <Button type="submit" disabled={isAuthSubmitting}>
                  {isAuthSubmitting ? t("admin.login.submitting") : t("admin.login.submit")}
                </Button>
              </div>
            </form>
          </Card>
        ) : (
          <>
            <div className="grid gap-4 md:grid-cols-4">
              <Card>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("admin.summary.feedback")}
                </p>
                <div className="mt-3 text-3xl font-semibold text-slate-900">
                  {dashboard?.summary.feedbackCount ?? 0}
                </div>
              </Card>
              <Card>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("admin.summary.issues")}
                </p>
                <div className="mt-3 text-3xl font-semibold text-slate-900">
                  {dashboard?.summary.issueCount ?? 0}
                </div>
              </Card>
              <Card>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("admin.summary.incidents")}
                </p>
                <div className="mt-3 text-3xl font-semibold text-slate-900">
                  {dashboard?.summary.incidentCount ?? 0}
                </div>
              </Card>
              <Card>
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
                  {t("admin.summary.session")}
                </p>
                <div className="mt-3 text-sm font-semibold text-slate-900">
                  {session.actor}
                </div>
                <div className="mt-1 text-sm text-slate-500">
                  {roleLabel[session.role] ?? session.role}
                </div>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-[1fr_1fr_1.1fr]">
              <Card className="grid gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-title text-slate-900">{t("admin.feedback.title")}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {t("admin.feedback.subtitle")}
                    </p>
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(dashboard?.summary.latestReportAt ?? null)}
                  </div>
                </div>

                {dashboardError ? (
                  <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                    {dashboardError}
                  </div>
                ) : null}

                {isLoadingDashboard ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
                    {t("common.loading")}
                  </div>
                ) : dashboard?.feedback.length ? (
                  dashboard.feedback.map((report) => (
                    <div key={report.id} className="grid gap-3 rounded-3xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">
                          {t("feedback.kind.feedback")}
                        </span>
                        <span className="text-xs text-slate-500">{formatDate(report.createdAt)}</span>
                      </div>
                      <p className="text-sm text-slate-800">{report.message}</p>
                      <div className="text-xs text-slate-500">
                        {t("admin.item.path")}: {report.pagePath ?? t("admin.empty.none")}
                      </div>
                      <JsonDetails label={t("admin.item.metadata")} value={report.metadata} />
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
                    {t("admin.empty.feedback")}
                  </div>
                )}
              </Card>

              <Card className="grid gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-title text-slate-900">{t("admin.issues.title")}</h2>
                    <p className="mt-1 text-sm text-slate-500">{t("admin.issues.subtitle")}</p>
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(dashboard?.summary.latestReportAt ?? null)}
                  </div>
                </div>

                {isLoadingDashboard ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
                    {t("common.loading")}
                  </div>
                ) : dashboard?.issues.length ? (
                  dashboard.issues.map((report) => (
                    <div key={report.id} className="grid gap-3 rounded-3xl border border-slate-200 bg-slate-50 p-4">
                      <div className="flex items-center justify-between gap-3">
                        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-amber-700">
                          {t("feedback.kind.issue")}
                        </span>
                        <span className="text-xs text-slate-500">{formatDate(report.createdAt)}</span>
                      </div>
                      <p className="text-sm text-slate-800">{report.message}</p>
                      <div className="text-xs text-slate-500">
                        {t("admin.item.path")}: {report.pagePath ?? t("admin.empty.none")}
                      </div>
                      <JsonDetails label={t("admin.item.metadata")} value={report.metadata} />
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
                    {t("admin.empty.issues")}
                  </div>
                )}
              </Card>

              <Card className="grid gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-title text-slate-900">{t("admin.incidents.title")}</h2>
                    <p className="mt-1 text-sm text-slate-500">
                      {t("admin.incidents.subtitle")}
                    </p>
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(dashboard?.summary.latestIncidentAt ?? null)}
                  </div>
                </div>

                {isLoadingDashboard ? (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 px-4 py-6 text-sm text-slate-500">
                    {t("common.loading")}
                  </div>
                ) : dashboard?.incidents.length ? (
                  dashboard.incidents.map((incident) => (
                    <div
                      key={incident.id}
                      className="grid gap-3 rounded-3xl border border-slate-200 bg-slate-50 p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap gap-2">
                          <span className="rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-rose-700">
                            {incident.event}
                          </span>
                          <span className="rounded-full bg-slate-200 px-3 py-1 text-xs font-semibold uppercase tracking-[0.2em] text-slate-700">
                            {t(`admin.incidentSource.${incident.source}`)}
                          </span>
                        </div>
                        <span className="text-xs text-slate-500">{formatDate(incident.createdAt)}</span>
                      </div>
                      <p className="text-sm font-medium text-slate-900">{incident.message}</p>
                      <div className="grid gap-1 text-xs text-slate-500">
                        <div>
                          {t("admin.item.path")}: {incident.pagePath ?? t("admin.empty.none")}
                        </div>
                        <div>
                          {t("admin.item.userAgent")}: {incident.userAgent ?? t("admin.empty.none")}
                        </div>
                      </div>
                      <JsonDetails label={t("admin.item.context")} value={incident.context} />
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
                    {t("admin.empty.incidents")}
                  </div>
                )}
              </Card>
            </div>

            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => void loadDashboard()}>
                {t("admin.refresh")}
              </Button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

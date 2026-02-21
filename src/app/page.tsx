"use client";

import { useEffect } from "react";
import Link from "next/link";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import { useI18n } from "../lib/i18n/provider";

export default function HomePage() {
  const { t } = useI18n();

  useEffect(() => {
     
    console.log("landing_view");
  }, []);

  return (
    <main
      id="main-content"
      className="min-h-screen bg-[radial-gradient(circle_at_top,_#f8fafc,_#e0f2fe_40%,_#fde68a_78%,_#fecaca)] px-6 py-16 text-slate-900"
    >
      <div className="mx-auto flex min-h-[70vh] max-w-3xl flex-col items-center justify-center gap-10 text-center">
        <Card className="w-full max-w-2xl text-center">
          <p className="mb-5 inline-flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-[11px] font-semibold uppercase tracking-[0.4em] text-white">
            {t("home.badge")}
          </p>
          <h1 className="text-display font-display text-slate-900">
            {t("home.title")}
          </h1>
          <p className="mt-4 text-body-lg text-slate-600">
            {t("home.subtitle")}
          </p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <Link href="/join" className="w-full">
              <Button size="lg" className="w-full">
                {t("home.join")}
              </Button>
            </Link>
            <Link href="/create" className="w-full">
              <Button variant="secondary" size="lg" className="w-full">
                {t("home.create")}
              </Button>
            </Link>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-4 text-sm font-semibold">
            <Link href="/account" className="text-sky-700 hover:text-sky-900">
              {t("home.account")}
            </Link>
            <Link href="/profile" className="text-slate-700 hover:text-slate-900">
              {t("home.profile")}
            </Link>
          </div>
        </Card>
      </div>
    </main>
  );
}

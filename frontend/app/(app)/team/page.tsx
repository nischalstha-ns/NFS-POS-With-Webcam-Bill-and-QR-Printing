"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslation } from "@/components/I18nProvider";
import { tx } from "@/lib/advanced";

// Phase A: Team merged into Settings > Staff. Old links/bookmarks to /team
// land on the Staff tab instead of a duplicate page.
export default function TeamRedirectPage() {
  const router = useRouter();
  const { t } = useTranslation();
  useEffect(() => {
    router.replace("/settings?tab=Staff");
  }, [router]);
  return (
    <p role="status" className="text-sm text-foreground-muted">
      {tx(t, "team.movedToSettings", "Team moved to Settings.")}{" "}
      <Link href="/settings?tab=Staff" className="font-medium text-brand hover:underline">
        {tx(t, "team.openStaffSettings", "Open Settings > Staff")}
      </Link>
    </p>
  );
}

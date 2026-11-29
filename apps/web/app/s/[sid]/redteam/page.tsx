import { Suspense } from "react";

import { PageSkeleton } from "@/components/PageSkeleton";
import { RedteamView } from "@/components/RedteamView";

export default function RedteamPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RedteamView />
    </Suspense>
  );
}

import { Suspense } from "react";

import { PageSkeleton } from "@/components/PageSkeleton";
import { RemountOnSearch } from "@/components/RemountOnSearch";
import { StudioView } from "@/components/StudioView";

export default function StudioPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RemountOnSearch keys={["demo", "auto", "text", "rule"]}>
        <StudioView />
      </RemountOnSearch>
    </Suspense>
  );
}

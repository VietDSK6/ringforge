import { Suspense } from "react";

import { PageSkeleton } from "@/components/PageSkeleton";
import { RemountOnSearch } from "@/components/RemountOnSearch";
import { CompareView } from "@/components/CompareView";

export default function ComparePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RemountOnSearch keys={["demo"]}>
        <CompareView />
      </RemountOnSearch>
    </Suspense>
  );
}

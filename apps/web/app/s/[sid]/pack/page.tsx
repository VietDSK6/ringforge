import { Suspense } from "react";

import { PageSkeleton } from "@/components/PageSkeleton";
import { RemountOnSearch } from "@/components/RemountOnSearch";
import { PackView } from "@/components/PackView";

export default function PackPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <RemountOnSearch keys={["demo"]}>
        <PackView />
      </RemountOnSearch>
    </Suspense>
  );
}

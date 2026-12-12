import type * as React from "react"
import type { FeatureKey } from "@memberadmin/contracts"
import { useFeature } from "@/app/modules"

/** Renders its children only while the release feature is on (docs/production-mode.md). */
export function Feature({
  name,
  children,
}: {
  name: FeatureKey
  children: React.ReactNode
}) {
  return useFeature(name) ? <>{children}</> : null
}

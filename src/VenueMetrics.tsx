import type { Paper } from "./core";

export function VenueMetrics({ paper }: { paper: Paper }) {
  if (!paper.published) return null;
  const { impact_factor, year, ccf } = paper.metrics || {};
  const level = ccf || (paper.ranks?.includes("ccf") ? "A" : null);
  if (!impact_factor && !level) return null;
  return (
    <span className="venueMetrics">
      {impact_factor && (
        <span title={`期刊影响因子（JCR ${year}）`}>
          IF {impact_factor} <small>({year})</small>
        </span>
      )}
      {level && <span title="CCF 推荐目录（2026 版）">CCF {level}</span>}
    </span>
  );
}

import { useEffect, useState } from "react";
import { safeServiceCall } from "../lib/safe-service-call";
import { supabase } from "../lib/supabase";
import { createAdminService, type MarketplaceSettings } from "../services/admin";
import { ErrorBlock, LoadingBlock } from "./Feedback";

const service = createAdminService(supabase);

export function MarketplaceRulesPanel({ section }: { section?: "rules" | "prohibited" | "all" }) {
  const [settings, setSettings] = useState<MarketplaceSettings | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    void safeServiceCall(() => service.fetchMarketplaceSettings()).then(result => {
      if (!active) return;
      if (result.error) setError(result.error.message);
      else { setSettings(result.data); setError(""); }
    });
    return () => { active = false; };
  }, [version]);
  if (error) return <ErrorBlock message={error} onRetry={() => setVersion(value => value + 1)} />;
  if (!settings) return <LoadingBlock label="Loading current marketplace rules…" />;
  return <section className="panel marketplace-rules-panel">
    {(section === "rules" || section === "all" || !section) && <div><h2>Marketplace rules</h2><p style={{ whiteSpace: "pre-wrap" }}>{settings.marketplaceRules}</p></div>}
    {(section === "prohibited" || section === "all" || !section) && <div><h2>Prohibited items</h2><p style={{ whiteSpace: "pre-wrap" }}>{settings.prohibitedItems}</p></div>}
    {(section === "all" || !section) && <div><h3>Current listing limits</h3><ul>
      <li>Up to {settings.limits.maxListingPhotos} photos, {Math.round(settings.limits.maxPhotoBytes / 1024 / 1024)} MB each</li>
      <li>Titles up to {settings.limits.maxTitleChars} characters; descriptions up to {settings.limits.maxDescriptionChars} characters</li>
      <li>Maximum price: Rs. {new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 }).format(settings.limits.maxPrice)}</li>
      <li>Up to {settings.limits.maxGuaranteeOptions} guarantee options per rental listing</li>
    </ul></div>}
  </section>;
}

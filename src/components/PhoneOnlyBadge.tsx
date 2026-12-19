import { Phone } from "lucide-react";
import { emailStatusLabels } from "../domain/leads/emailStatus";

export default function PhoneOnlyBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2 py-1 text-[11px] font-semibold text-warning">
      <Phone size={11} />{emailStatusLabels.not_found}
    </span>
  );
}

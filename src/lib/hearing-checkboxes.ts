// [HSLD-13-ST42] The dashboard's workflow checkboxes, kept once for the client
// grid, the edit form and updateHearing. Each has a `<field>_at` stamp column
// that is set when it is ticked and cleared when it is unticked.
export const HEARING_CHECKBOX_FIELDS = [
  "task_assigned",
  "rep_docs_complete",
  "fee_agreement_complete",
  "five_day_notice",
  "phi_sheet_complete",
  "post_hrg_report",
] as const;
export type HearingCheckboxField = (typeof HEARING_CHECKBOX_FIELDS)[number];

export function isHearingCheckboxField(f: string): f is HearingCheckboxField {
  return (HEARING_CHECKBOX_FIELDS as readonly string[]).includes(f);
}

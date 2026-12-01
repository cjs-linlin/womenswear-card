export const RUNTIME_PROJECTION_VERSION='20261201123000';
export const RUNTIME_PROJECTION_NAME='card_template_projection';
export const PROJECTION_ADDED_FUNCTION_CONTRACT=Object.freeze([
  Object.freeze({schema:'card_app',name:'cards_v4_template_projection',arguments:'p_mid text, p_template jsonb, p_detail boolean',result:'jsonb',volatility:'s',write:false}),
]);
export const RUNTIME_PROJECTION_FUNCTION_NAMES=Object.freeze(['cards_v4_template_projection','cards_v3_template_projection','runtime_v2_rows','card_runtime_v1_query','card_runtime_v2_query']);
export const RUNTIME_PROJECTION_DEFINITION_HASHES=Object.freeze({
  "card_app.cards_v3_template_projection(p_mid text, p_template jsonb)": "d189ceea66b40a8afda59dec3acab8a399d3b99ca2ffa190ae895e8e30eaafbf",
  "card_app.cards_v4_template_projection(p_mid text, p_template jsonb, p_detail boolean)": "4baba8a58b09e0e62f9e6f5a3ccc847be5d2e736103339475f0449234b5b7312",
  "card_app.runtime_v2_rows(p_dataset text, p_selector jsonb, p_template jsonb, p_window jsonb, p_after jsonb)": "1fec3613c3e63a20756839892bef4772ae681631203dc0e28a7dc6bf4b4e6040",
  "public.card_runtime_v1_query(p_context jsonb, p_args jsonb)": "089c0b5004b88245c49f07f46e8e20eac998b8b60452e9847636a43c1c737191",
  "public.card_runtime_v2_query(p_context jsonb, p_args jsonb)": "c09fe445be00ea42cd423032876975dbfbbc0ea71d03c6f22770414e77df979f"
}); // PROJECTION_HASHES

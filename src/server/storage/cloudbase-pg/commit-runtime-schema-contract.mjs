export const RUNTIME_COMMIT_VERSION='20261201133000';
export const RUNTIME_COMMIT_NAME='card_runtime_commit_slots';
export const COMMIT_ADDED_FUNCTION_CONTRACT=Object.freeze([
  Object.freeze({schema:'card_app',name:'cards_v5_revision_slots',arguments:'p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb',result:'text',volatility:'v',write:true}),
]);
export const RUNTIME_COMMIT_FUNCTION_NAMES=Object.freeze(['cards_v5_revision_slots','card_cards_v2_commit','card_runtime_v1_query']);
export const RUNTIME_COMMIT_DEFINITION_HASHES=Object.freeze({
  "card_app.cards_v5_revision_slots(p_merchant_id text, p_template_id text, p_revision_id text, p_canonical_text text, p_fingerprint text, p_snapshot jsonb, p_private jsonb)": "c46d520a6fa8cd24ca1010c93f1c014fb9f5bd300c8817f75f2a7be946945aeb",
  "public.card_cards_v2_commit(p_context jsonb, p_args jsonb)": "8172ef05b4e20cc06707153c8dce38a5f952d044a0d8457b1596ea5efbc17dae",
  "public.card_runtime_v1_query(p_context jsonb, p_args jsonb)": "c0480ebe6ac85821cb370ad9dc3480e36b12c978da1de8a046b9382f015e88da"
}); // COMMIT_HASHES

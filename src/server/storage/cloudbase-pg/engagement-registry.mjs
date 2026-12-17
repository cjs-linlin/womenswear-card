const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const keys = (value, names, optional = []) => object(value) && names.every(name => Object.hasOwn(value, name)) && Object.keys(value).every(name => names.includes(name) || optional.includes(name));
const text = (value, max = 128) => typeof value === 'string' && value.length <= max;
const id = value => text(value) && value.length > 0;
const time = value => Number.isSafeInteger(value) && Math.abs(value) <= 8_640_000_000_000_000;
const count = value => Number.isSafeInteger(value) && value >= 0;
export const isEngagementQuestions = value => Array.isArray(value) && value.length <= 20
  && new Set(value.map(row => row?.id)).size === value.length && value.every(row => keys(row,
    ['id', 'title', 'type', 'required', 'placeholder', 'options']) && id(row.id) && text(row.title, 100)
    && ['text', 'textarea', 'select', 'multiple'].includes(row.type) && typeof row.required === 'boolean'
    && text(row.placeholder, 160) && Array.isArray(row.options) && row.options.length <= 30
    && row.options.every(option => text(option, 80) && option.length > 0)
    && new Set(row.options).size === row.options.length
    && (['select', 'multiple'].includes(row.type) ? row.options.length > 0 : row.options.length === 0));
const answers = value => object(value) && Object.keys(value).length <= 20 && Object.entries(value).every(([key, answer]) => id(key)
  && (text(answer, 1000) || Array.isArray(answer) && answer.length <= 30 && answer.every(option => text(option, 80))));
export const isEngagementContact = value => keys(value, ['revision', 'questions', 'contact']) && id(value.revision)
  && isEngagementQuestions(value.questions) && (keys(value.contact, ['locked', 'maskedPhone']) && value.contact.locked === true
    && text(value.contact.maskedPhone, 40) || keys(value.contact, ['locked', 'maskedPhone', 'name', 'phone', 'address', 'qrMediaId'])
    && value.contact.locked === false && text(value.contact.maskedPhone, 40) && text(value.contact.name, 100)
    && text(value.contact.phone, 40) && text(value.contact.address, 240) && text(value.contact.qrMediaId));
const blobRef = value => keys(value, ['bucket', 'objectKey', 'contentType', 'bytes', 'sha256']) && text(value.bucket, 256) && value.bucket.length > 0
  && text(value.objectKey, 2048) && value.objectKey.length > 0 && text(value.contentType, 100) && value.contentType.length > 0
  && count(value.bytes) && value.bytes > 0 && value.bytes <= 18 * 1024 * 1024 && /^[0-9a-f]{64}$/.test(value.sha256);
const notification = value => keys(value, ['record', 'delivery']) && keys(value.delivery, ['pending', 'delivered', 'failed', 'unknown'])
  && Object.values(value.delivery).every(count) && (value.record === null || keys(value.record,
    ['bindingId', 'mode', 'enabled', 'groupName', 'lastTestAtMs', 'lastTestResult', 'secretHex', 'rateKey']) && id(value.record.bindingId)
    && ['simulated', 'wecom'].includes(value.record.mode) && typeof value.record.enabled === 'boolean' && text(value.record.groupName, 80)
    && (value.record.lastTestAtMs === null || time(value.record.lastTestAtMs))
    && [null, 'succeeded', 'failed', 'unknown'].includes(value.record.lastTestResult)
    && (value.record.secretHex === null || typeof value.record.secretHex === 'string' && /^[0-9a-f]{56,1200}$/.test(value.record.secretHex)
      && value.record.secretHex.length % 2 === 0)
    && (value.record.rateKey === null || typeof value.record.rateKey === 'string' && /^wecom:[0-9a-f]{64}$/.test(value.record.rateKey))
    && (value.record.mode !== 'simulated' || value.record.secretHex === null && value.record.rateKey === null));
const leadPayload = value => keys(value, ['card', 'revision', 'cardName', 'merchantName', 'submittedAt', 'questions', 'answers'], ['questionnaireSchemaVersion','intentProducts'])
  && text(value.card, 128) && id(value.revision) && text(value.cardName, 100) && text(value.merchantName, 100)
  && time(value.submittedAt) && (isEngagementQuestions(value.questions) || Array.isArray(value.questions) && value.questions.every(q => keys(q,['id','title','type','required','placeholder','options','visible']) && typeof q.visible==='boolean' && isEngagementQuestions([Object.fromEntries(Object.entries(q).filter(([key])=>key!=='visible'))]))) && answers(value.answers)
  && (value.questionnaireSchemaVersion === undefined || [1,2].includes(value.questionnaireSchemaVersion))
  && (value.intentProducts === undefined || Array.isArray(value.intentProducts) && value.intentProducts.length<=20000 && value.intentProducts.every(product=>keys(product,['id','name','sku'])&&id(product.id)&&text(product.name,100)&&text(product.sku,80)));
const job = value => keys(value, ['id', 'merchantId', 'bindingId', 'groupName', 'kind', 'mode', 'attempts', 'claimToken', 'claimDeadlineMs', 'payload'])
  && text(value.id, 256) && id(value.merchantId) && id(value.bindingId) && text(value.groupName, 80)
  && ['lead', 'test'].includes(value.kind) && ['simulated', 'wecom'].includes(value.mode) && count(value.attempts) && value.attempts >= 1 && value.attempts <= 4
  && id(value.claimToken) && time(value.claimDeadlineMs) && (value.kind === 'lead' ? leadPayload(value.payload)
    : keys(value.payload, ['groupName', 'atMs', 'mode']) && text(value.payload.groupName, 80) && time(value.payload.atMs)
      && value.payload.mode === value.mode);
const specifications = [
  ['visitor_create', 'write', value => keys(value, ['visitorDigest']) && typeof value.visitorDigest === 'string' && /^[0-9a-f]{64}$/.test(value.visitorDigest)],
  ['contact_get', 'read', isEngagementContact],
  ['contact_prepare', 'read', value => keys(value, ['revision', 'questions']) && id(value.revision) && isEngagementQuestions(value.questions)],
  ['contact_submit', 'write', isEngagementContact],
  ['contact_qr_ref', 'read', value => keys(value, ['ref']) && blobRef(value.ref)],
  ['notification_get', 'read', notification], ['notification_save', 'write', notification],
  ['notification_enqueue', 'write', value => keys(value, ['enqueued', 'id']) && typeof value.enqueued === 'boolean'
    && (value.id === null || text(value.id, 256) && value.id.startsWith('lead:')) && (value.enqueued ? value.id !== null : true)],
  ['notification_claim', 'write', value => keys(value, ['job']) && (value.job === null || job(value.job))],
  ['notification_check', 'read', value => keys(value, ['allowed']) && typeof value.allowed === 'boolean'],
  ['notification_finish', 'write', value => keys(value, ['recorded']) && typeof value.recorded === 'boolean'],
];
export const ENGAGEMENT_OPERATIONS = Object.freeze(Object.fromEntries(specifications.map(([operation, effect]) =>
  [operation, Object.freeze({ name: `card_engagement_v1_${operation}`, effect })])));
export const ENGAGEMENT_RPC_DESCRIPTORS = Object.freeze(specifications.map(([operation, effect, validateResult]) => Object.freeze({
  name: ENGAGEMENT_OPERATIONS[operation].name, effect, retry: 'none', maxResponseBytes: 2 * 1024 * 1024,
  allow204: false, allowNull: false, allowArray: false, allowScalar: false, validateResult,
})));

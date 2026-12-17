import { MerchantStoreError, StorageConfigurationError } from '../errors.mjs';

export const ERROR_PROTOCOL_PREFIX = 'CARD_ERROR_V1:';

// Every entry is a finite message from the existing Node store. In particular,
// user-supplied question titles are deliberately not a remote error capability.
export const BUSINESS_ERROR_TUPLES = Object.freeze([
  ['invalid_input', 'merchant_id_required', 400, '账号 ID不能为空，且不能超过 128 个字符。'],
  ['invalid_input', 'merchant_name_required', 400, '账号名称不能为空，且不能超过 100 个字符。'],
  ['invalid_input', 'development_identity_required', 400, '测试身份不能为空，且不能超过 128 个字符。'],
  ['invalid_input', 'invite_code_required', 400, '开通码不能为空，且不能超过 128 个字符。'],
  ['invalid_input', 'company_name_required', 400, '名称不能为空，且不能超过 100 个字符。'],
  ['invalid_input', 'enabled_boolean', 400, '开通状态必须为布尔值。'],
  ['invalid_input', 'wechat_app_configuration', 400, '小程序账号配置无效。'],
  ['invalid_input', 'company_description', 400, '简介必须为字符串，且不能超过 1000 个字符。'],
  ['invalid_input', 'item_text', 400, '条目需要是文字。'],
  ['invalid_input', 'item_length', 400, '条目不能超过 128 字。'],
  ['invalid_input', 'item_identifier', 400, '条目不正确。'],
  ['invalid_input', 'item_title_text', 400, '条目名称需要是文字。'],
  ['invalid_input', 'item_title_required', 400, '请输入条目名称。'],
  ['invalid_input', 'item_title_length', 400, '条目名称不能超过 100 字。'],
  ['invalid_input', 'item_description_text', 400, '条目说明需要是文字。'],
  ['invalid_input', 'item_description_length', 400, '条目说明不能超过 1000 字。'],
  ['invalid_input', 'image_text', 400, '图片需要是文字。'],
  ['invalid_input', 'image_required', 400, '请输入图片。'],
  ['invalid_input', 'image_length', 400, '图片不能超过 128 字。'],
  ['invalid_input', 'image_identifier', 400, '图片不正确。'],
  ['invalid_input', 'image_limit_one', 400, '图片最多可选 1 项。'],
  ['invalid_input', 'image_limit_nine', 400, '图片最多可选 9 项。'],
  ['invalid_input', 'image_limit_twenty', 400, '图片最多可选 20 项。'],
  ['invalid_input', 'image_duplicates', 400, '图片存在重复项。'],
  ['invalid_input', 'name_text', 400, '名称需要是文字。'],
  ['invalid_input', 'name_required', 400, '请输入名称。'],
  ['invalid_input', 'name_length', 400, '名称不能超过 100 字。'],
  ['invalid_input', 'description_text', 400, '简介需要是文字。'],
  ['invalid_input', 'description_length', 400, '简介不能超过 1000 字。'],
  ['invalid_input', 'description_object', 400, '简介格式不正确。'],
  ['invalid_input', 'description_enabled', 400, '简介状态不正确。'],
  ['invalid_input', 'english_name_text', 400, '英文名称需要是文字。'],
  ['invalid_input', 'english_name_length', 400, '英文名称不能超过 100 字。'],
  ['invalid_input', 'slogan_text', 400, '简短介绍需要是文字。'],
  ['invalid_input', 'slogan_length', 400, '简短介绍不能超过 160 字。'],
  ['invalid_input', 'intro_media_text', 400, '简介媒体需要是文字。'],
  ['invalid_input', 'intro_media_required', 400, '请输入简介媒体。'],
  ['invalid_input', 'intro_media_length', 400, '简介媒体不能超过 128 字。'],
  ['invalid_input', 'intro_media_identifier', 400, '简介媒体不正确。'],
  ['invalid_input', 'intro_media_limit', 400, '简介媒体最多可选 20 项。'],
  ['invalid_input', 'intro_media_duplicates', 400, '简介媒体存在重复项。'],
  ['invalid_input', 'section_object', 400, '栏目格式不正确。'],
  ['invalid_input', 'section_enabled', 400, '栏目启用状态不正确。'],
  ['invalid_input', 'section_items_limit', 400, '每个模块最多保存 30 个条目。'],
  ['invalid_input', 'section_items_duplicates', 400, '模块条目存在重复项。'],
  ['invalid_input', 'section_title_text', 400, '栏目标题需要是文字。'],
  ['invalid_input', 'section_title_length', 400, '栏目标题不能超过 20 字。'],
  ['invalid_input', 'media_missing_or_kind', 400, '有媒体文件不存在或类型不符合要求，请重新选择。'],
  ['invalid_input', 'media_selection', 400, '请选择有效的图片或视频。'],
  ['invalid_input', 'media_encoding', 400, '文件数据格式不正确。'],
  ['invalid_input', 'poster_encoding', 400, '视频封面无效。'],
  ['invalid_input', 'poster_selection', 400, '视频封面无效，请重新选择视频。'],
  ['invalid_input', 'source_image_text', 400, '原始图片需要是文字。'],
  ['invalid_input', 'source_image_required', 400, '请输入原始图片。'],
  ['invalid_input', 'source_image_length', 400, '原始图片不能超过 128 字。'],
  ['invalid_input', 'source_image_identifier', 400, '原始图片不正确。'],
  ['invalid_input', 'source_image_missing', 400, '原始图片无法读取，请重新选择。'],
  ['invalid_input', 'contact_name_text', 400, '联系人需要是文字。'],
  ['invalid_input', 'contact_name_length', 400, '联系人不能超过 100 字。'],
  ['invalid_input', 'contact_phone_text', 400, '联系电话需要是文字。'],
  ['invalid_input', 'contact_phone_required', 400, '请输入联系电话。'],
  ['invalid_input', 'contact_phone_length', 400, '联系电话不能超过 40 字。'],
  ['invalid_input', 'contact_phone_format', 400, '请输入有效的联系电话。'],
  ['invalid_input', 'contact_address_text', 400, '地址需要是文字。'],
  ['invalid_input', 'contact_address_length', 400, '地址不能超过 240 字。'],
  ['invalid_input', 'contact_qr_text', 400, '联系二维码需要是文字。'],
  ['invalid_input', 'contact_qr_length', 400, '联系二维码不能超过 128 字。'],
  ['invalid_input', 'contact_qr_identifier', 400, '联系二维码不正确。'],
  ['invalid_input', 'question_count', 400, '问卷需要 1 至 20 道题目。'],
  ['invalid_input', 'question_id_text', 400, '题目 ID需要是文字。'],
  ['invalid_input', 'question_id_length', 400, '题目 ID不能超过 128 字。'],
  ['invalid_input', 'question_id_identifier', 400, '题目 ID不正确。'],
  ['invalid_input', 'question_type', 400, '请选择有效的题型。'],
  ['invalid_input', 'question_options_count', 400, '选择题需要 1 至 30 个选项。'],
  ['invalid_input', 'question_options_duplicates', 400, '选择题选项存在重复。'],
  ['invalid_input', 'question_option_text', 400, '选项需要是文字。'],
  ['invalid_input', 'question_option_required', 400, '请输入选项。'],
  ['invalid_input', 'question_option_length', 400, '选项不能超过 80 字。'],
  ['invalid_input', 'question_title_text', 400, '题目名称需要是文字。'],
  ['invalid_input', 'question_title_required', 400, '请输入题目名称。'],
  ['invalid_input', 'question_title_length', 400, '题目名称不能超过 100 字。'],
  ['invalid_input', 'question_placeholder_text', 400, '输入提示需要是文字。'],
  ['invalid_input', 'question_placeholder_length', 400, '输入提示不能超过 160 字。'],
  ['invalid_input', 'question_required_boolean', 400, '必填状态不正确。'],
  ['invalid_input', 'question_ids_duplicates', 400, '题目 ID 存在重复。'],
  ['invalid_input', 'category_name_text', 400, '分类名称需要是文字。'],
  ['invalid_input', 'category_name_required', 400, '请输入分类名称。'],
  ['invalid_input', 'category_name_length', 400, '分类名称不能超过 40 字。'],
  ['invalid_input', 'tag_name_text', 400, '标签名称需要是文字。'],
  ['invalid_input', 'tag_name_required', 400, '请输入标签名称。'],
  ['invalid_input', 'tag_name_length', 400, '标签名称不能超过 40 字。'],
  ['invalid_input', 'keyword_text', 400, '关键词需要是文字。'],
  ['invalid_input', 'keyword_length', 400, '关键词不能超过 100 字。'],
  ['invalid_input', 'category_text', 400, '分类需要是文字。'],
  ['invalid_input', 'category_length', 400, '分类不能超过 128 字。'],
  ['invalid_input', 'category_identifier', 400, '分类不正确。'],
  ['invalid_input', 'tag_text', 400, '标签需要是文字。'],
  ['invalid_input', 'tag_required', 400, '请输入标签。'],
  ['invalid_input', 'tag_length', 400, '标签不能超过 128 字。'],
  ['invalid_input', 'tag_identifier', 400, '标签不正确。'],
  ['invalid_input', 'tag_limit', 400, '标签最多可选 30 项。'],
  ['invalid_input', 'tag_duplicates', 400, '标签存在重复项。'],
  ['invalid_input', 'page_number', 400, '页码不正确。'],
  ['invalid_input', 'page_size', 400, '每页数量不正确。'],
  ['invalid_input', 'product_name_text', 400, '内容名称需要是文字。'],
  ['invalid_input', 'product_name_required', 400, '请输入内容名称。'],
  ['invalid_input', 'product_name_length', 400, '内容名称不能超过 100 字。'],
  ['invalid_input', 'product_sku_text', 400, '编号需要是文字。'],
  ['invalid_input', 'product_sku_length', 400, '编号不能超过 80 字。'],
  ['invalid_input', 'product_description_text', 400, '内容说明需要是文字。'],
  ['invalid_input', 'product_description_length', 400, '内容说明不能超过 1000 字。'],
  ['invalid_input', 'product_image_text', 400, '内容图片需要是文字。'],
  ['invalid_input', 'product_image_required', 400, '请输入内容图片。'],
  ['invalid_input', 'product_image_length', 400, '内容图片不能超过 128 字。'],
  ['invalid_input', 'product_image_identifier', 400, '内容图片不正确。'],
  ['invalid_input', 'product_image_count', 400, '请选择 1 至 9 项内容图片。'],
  ['invalid_input', 'product_image_duplicates', 400, '内容图片存在重复项。'],
  ['invalid_input', 'product_category_missing', 400, '分类不存在，请重新选择。'],
  ['invalid_input', 'product_tag_missing', 400, '有标签不存在，请重新选择。'],
  ['invalid_input', 'product_archived_boolean', 400, '内容状态不正确。'],
  ['invalid_invite', 'input_required', 400, '请输入有效开通码。'],
  ['invalid_invite', 'invalid_or_expired', 400, '开通码无效、已使用或已过期。'],
  ['invalid_card_selection', 'intro_items', 400, '介绍页选择不正确。'],
  ['invalid_card_selection', 'products', 400, '内容选择不正确。'],
  ['invalid_card_selection', 'positive_limit', 400, '展示上限必须为正整数。'],
  ['invalid_card_selection', 'template_name', 400, '模板名称必填，且不能超过 100 个字符。'],
  ['invalid_card_selection', 'sections_object', 400, '介绍页内容配置不正确。'],
  ['invalid_card_selection', 'intro_selection', 400, '简介选择不正确。'],
  ['invalid_card_selection', 'section_selection', 400, '介绍页内容选择不正确。'],
  ['invalid_card_selection', 'categories', 400, '内容分类选择不正确。'],
  ['invalid_card_selection', 'category_duplicates', 400, '内容分类出现重复。'],
  ['invalid_card_selection', 'product_count', 400, '每张本地测试名片最多勾选 20000 项内容。'],
  ['invalid_card_answers', 'answers_required', 400, '请填写留言内容。'],
  ['invalid_card_answers', 'unknown_question', 400, '答案中有当前问卷未包含的题目。'],
  ['invalid_submission_key', 'default', 400, '当前提交无效，请重新打开问卷。'],
  ['invalid_notification_settings', 'simulated_settings', 400, '配置需要启用状态和不超过 80 个字符的模拟群名称。'],
  ['invalid_notification_settings', 'wecom_test_required', 400, '保存接收群后，请先测试再开启通知。'],
  ['invalid_wecom_address', 'default', 400, '请粘贴 WeCom 群机器人生成的完整地址。'],
  ['invalid_platform_contact', 'wechat_id_text', 400, '微信号格式不正确。'],
  ['invalid_platform_contact', 'wechat_id_length', 400, '微信号最多 64 字。'],
  ['invalid_platform_contact', 'phone_text', 400, '联系电话格式不正确。'],
  ['invalid_platform_contact', 'phone_length', 400, '联系电话最多 30 字。'],
  ['invalid_platform_contact', 'note_text', 400, '引导说明格式不正确。'],
  ['invalid_platform_contact', 'note_length', 400, '引导说明最多 100 字。'],
  ['invalid_platform_contact', 'qr_id_text', 400, '二维码格式不正确。'],
  ['invalid_platform_contact', 'qr_id_length', 400, '二维码最多 128 字。'],
  ['invalid_platform_contact', 'wechat_id_format', 400, '微信号仅支持字母、数字、下划线和短横线。'],
  ['invalid_platform_contact', 'phone_format', 400, '请填写有效的联系电话。'],
  ['invalid_platform_contact', 'fields', 400, '联系方式配置格式不正确。'],
  ['invalid_platform_contact', 'qr_missing', 400, '请选择已上传的平台二维码。'],
  ['invalid_platform_contact', 'qr_selection', 400, '请选择二维码图片。'],
  ['invalid_platform_contact', 'qr_limit', 400, '请选择不超过 5 MB 的二维码图片。'],
  ['invalid_platform_contact', 'qr_encoding', 400, '图片数据格式不正确。'],
  ['merchant_session_required', 'default', 401, '登录已过期，请重新登录。'],
  ['card_visitor_required', 'default', 401, '访客会话无效或已过期，请重新提交。'],
  ['merchant_disabled', 'default', 403, '账号工作台已停用。'],
  ['merchant_expired', 'default', 403, '账号已到期，请联系管理员。'],
  ['card_contact_locked', 'default', 403, '提交问卷后可查看联系二维码。'],
  ['merchant_not_found', 'default', 404, '账号不存在。'],
  ['media_not_found', 'media_missing', 404, '媒体文件不存在。'],
  ['media_not_found', 'poster_missing', 404, '视频封面不存在。'],
  ['media_not_found', 'card_media_missing', 404, '当前名片未展示该媒体。'],
  ['media_not_found', 'platform_qr_missing', 404, '二维码暂不可用。'],
  ['term_not_found', 'category_missing', 404, '分类不存在。'],
  ['term_not_found', 'tag_missing', 404, '标签不存在。'],
  ['term_not_found', 'term_missing', 404, '该分类或标签不存在。'],
  ['product_not_found', 'product_missing', 404, '内容不存在。'],
  ['product_not_found', 'card_product_missing', 404, '当前名片未展示该内容。'],
  ['template_not_found', 'default', 404, '该名片模板不存在。'],
  ['card_not_found', 'card_inactive', 404, '这张名片已失效或已更新，请重新打开。'],
  ['card_not_found', 'card_contact_missing', 404, '这张名片的联系资料不可用。'],
  ['company_item_not_found', 'default', 404, '当前名片未展示该内容。'],
  ['contact_qr_missing', 'default', 404, '这张名片没有联系二维码。'],
  ['identity_already_bound', 'wechat_bound', 409, '该微信已绑定账号，请重新登录。'],
  ['identity_already_bound', 'identity_bound', 409, '该身份已绑定账号。'],
  ['identity_already_bound', 'identity_changed', 409, '账号信息已更新，请重新登录。'],
  ['duplicate_term', 'duplicate_category', 409, '已有同名分类。'],
  ['duplicate_term', 'duplicate_tag', 409, '已有同名标签。'],
  ['category_in_use', 'default', 409, '这个分类仍有内容使用，请先调整内容分类。'],
  ['card_revision_changed', 'card_changed', 409, '名片已更新，请核对后再继续。'],
  ['card_revision_changed', 'questionnaire_changed', 409, '问卷已更新，请核对后再提交。'],
  ['card_questionnaire_disabled', 'default', 409, '问卷已关闭。'],
  ['submission_key_reused', 'default', 409, '留言已经提交，请重新打开联系方式。'],
  ['notification_changed', 'default', 409, '通知设置已更新，请刷新页面后再操作。'],
  ['notification_not_bound', 'default', 409, '请先绑定接收群。'],
  ['notification_test_required', 'default', 409, '请先发送测试消息并确认群内收到。'],
  ['notification_not_enabled', 'default', 409, '请先启用并保存模拟通知设置。'],
  ['notification_test_running', 'default', 409, '测试通知正在发送，请稍后查看结果。'],
  ['media_too_large', 'image_limit', 413, '文件大小不能超过 5 MB。'],
  ['media_too_large', 'video_limit', 413, '文件大小不能超过 18 MB。'],
  ['media_too_large', 'platform_qr_limit', 413, '二维码图片不能超过 5 MB。'],
  ['unsupported_media', 'media_type', 415, '请上传 JPEG、PNG、WebP、GIF 图片或 MP4 视频。'],
  ['unsupported_media', 'platform_qr_type', 415, '请上传 JPEG、PNG、WebP 或 GIF 图片。'],
  ['notification_rate_limited', 'default', 429, '这一分钟内通知任务已满，请稍后再测试。'],
  ['invalid_card_snapshot', 'default', 500, '名片历史版本数据不完整，配置迁移已停止。'],
  ['card_revision_conflict', 'default', 500, '名片版本校验失败，请联系管理员。'],
  ['wechat_configuration_error', 'default', 503, '登录服务暂不可用，请稍后重试。'],
  ['wecom_unavailable', 'default', 503, 'WeCom 通道暂不可用，请联系平台管理员。'],
  ['storage_configuration_error', 'default', 503, '存储配置无效，请检查服务端设置。'],
  ['storage_backend_unavailable', 'default', 503, '所选存储后端暂不可用。'],
  ['storage_closed', 'default', 503, '存储已关闭。'],
].map(([code, messageKey, status, message]) => Object.freeze({ code, messageKey, status, message })));

const tuplesByCode = new Map();
for (const tuple of BUSINESS_ERROR_TUPLES) {
  if (!tuplesByCode.has(tuple.code)) tuplesByCode.set(tuple.code, new Map());
  const keys = tuplesByCode.get(tuple.code);
  if (keys.has(tuple.messageKey)) throw new Error('Duplicate business error tuple.');
  keys.set(tuple.messageKey, tuple);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = new Set(['timeout', 'network', 'cancelled', 'credentials', 'protocol', 'response_limit']);
const JSON_STRING = '"(?:[^"\\\\\\u0000-\\u001f]|\\\\(?:["\\\\/bfnrt]|u[0-9a-fA-F]{4}))*"';
const TWO_STRING_FIELDS = new RegExp('^\\s*\\{\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING
  + '\\s*,\\s*' + JSON_STRING + '\\s*:\\s*' + JSON_STRING + '\\s*\\}\\s*$');

export function controlledRequestId(value) {
  return typeof value === 'string' && UUID.test(value) ? value : undefined;
}

function attachRequestId(error, requestId) {
  const safeId = controlledRequestId(requestId);
  if (safeId !== undefined) error.requestId = safeId;
  return error;
}

export function createBackendUnavailableError(reason = 'protocol', requestId) {
  const error = new StorageConfigurationError('storage_backend_unavailable');
  error.reason = REASONS.has(reason) ? reason : 'protocol';
  return attachRequestId(error, requestId);
}

// A null result means the caller must use a controlled backend error, never
// infer business semantics from SQLSTATE, DETAIL, HINT, or free-form text.
export function decodeBusinessError({ status, payload } = {}) {
  try {
    if (!Number.isInteger(status) || status < 400 || status > 599
      || !payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    if (payload.code !== `DATABASE_PT${status}` && payload.code !== `PT${status}`) return null;
    if (typeof payload.message !== 'string' || !payload.message.startsWith(ERROR_PROTOCOL_PREFIX)) return null;
    const suffix = payload.message.slice(ERROR_PROTOCOL_PREFIX.length);
    if (Buffer.byteLength(suffix, 'utf8') > 2048 || !TWO_STRING_FIELDS.test(suffix)) return null;
    const envelope = JSON.parse(suffix);
    const fields = Object.keys(envelope);
    if (fields.length !== 2 || !Object.hasOwn(envelope, 'code') || !Object.hasOwn(envelope, 'messageKey')
      || typeof envelope.code !== 'string' || typeof envelope.messageKey !== 'string') return null;
    const tuple = tuplesByCode.get(envelope.code)?.get(envelope.messageKey);
    if (!tuple || tuple.status !== status) return null;
    return attachRequestId(new MerchantStoreError(tuple.code, tuple.status, tuple.message), payload.requestId);
  } catch {
    return null;
  }
}

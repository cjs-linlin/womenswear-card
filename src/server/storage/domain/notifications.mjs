// Mechanically shared message formatting; no network or persistence.
export const RETRY_DELAYS = [2000, 10_000, 60_000];
export const ATTEMPT_TIMEOUT_MS = 5000;
export const CLAIM_TIMEOUT_MS = 30_000;
export const BATCH_SIZE = 20;
export const MESSAGE_BYTES = 2048;
export const minute = 60_000;
export const CHANNEL_LIMIT_PER_MINUTE = 20;
export const OUTCOMES = new Set(['delivered', 'retry', 'failed', 'unknown']);
export const WECOM_FIELDS = new Set(['mode', 'revision', 'enabled', 'groupName', 'webhookUrl']);
export const wecomDate = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai',
});


export function inline(text) {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
}

export function truncateUtf8(text, limit) {
  if (Buffer.byteLength(text) <= limit) return text;
  const suffix = '…';
  const characters = [];
  let bytes = Buffer.byteLength(suffix);
  for (const character of text) {
    bytes += Buffer.byteLength(character);
    if (bytes > limit) break;
    characters.push(character);
  }
  return characters.join('') + suffix;
}

const DEFAULT_FIELD_LABELS = {
  businessType: '来访目的',
  requirement: '留言内容',
  quantity: '补充信息',
  contact: '联系方式',
};

export function answerText(answer) {
  return inline(Array.isArray(answer) ? answer.join('、') : answer) || '未填写';
}

export function leadMessage(lead) {
  const source = [truncateUtf8(inline(lead.cardName), 150), lead.card?.slice(-10)].filter(Boolean).join(' · ');
  const heading = [
    '名片工具 · 新留言',
    '账号：' + (truncateUtf8(inline(lead.merchantName), 150) || '名片工具'),
    '来源：' + (source || '名片工具'),
    '提交时间：' + wecomDate.format(lead.submittedAt) + '（北京时间）',
  ];
  if (Array.isArray(lead.intentProducts) && lead.intentProducts.length) {
    const names=lead.intentProducts.slice(0,4).map(product=>inline(product.name)+(inline(product.sku)?'（'+inline(product.sku)+'）':''));
    heading.push('意向：'+truncateUtf8(names.join('、')+(lead.intentProducts.length>4?'…':''),400));
  }
  const questions = new Map(lead.questions.filter(question=>lead.questionnaireSchemaVersion!==2||question.visible!==false).map(question => [question.id, question.title]));
  const remaining = MESSAGE_BYTES - Buffer.byteLength(heading.join('\n')) - 1;
  const fields = Object.entries(DEFAULT_FIELD_LABELS).map(([id, fallback]) => [
    truncateUtf8(inline(questions.get(id)) || fallback, 72),
    answerText(lead.answers[id]),
    id,
  ]);
  const otherFields = [...questions].filter(([id]) => !Object.hasOwn(DEFAULT_FIELD_LABELS, id));
  const budgets = { businessType: 180, requirement: Math.max(300, remaining - 940), quantity: 150, contact: 200 };
  const details = fields.map(([label, value, id]) => label + '：' + truncateUtf8(value, budgets[id]));
  if (otherFields.length) details.push(...otherFields.map(([id, title]) => (
    truncateUtf8(inline(title), 72) + '：' + answerText(lead.answers[id])
  )));
  return truncateUtf8([...heading, ...details].join('\n'), MESSAGE_BYTES);
}

export function syntheticMessage(groupName, time, mode) {
  if (mode === 'wecom') {
    return [
      '名片工具 · 群通知测试',
      '这是一条测试消息。收到后可在小程序开启留言通知。',
      '接收群：' + (groupName || '已绑定的 WeCom 群'),
      '测试时间：' + wecomDate.format(time) + '（北京时间）',
    ].join('\n');
  }
  return [
    '名片工具 · 群通知联调测试',
    '这是一条合成测试消息。',
    '模拟接收群：' + (groupName || '默认测试群'),
    '测试时间：' + new Date(time).toISOString(),
  ].join('\n');
}


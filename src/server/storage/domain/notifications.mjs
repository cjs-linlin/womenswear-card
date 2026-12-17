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

export function answerText(answer) {
  return inline(Array.isArray(answer) ? answer.join('、') : answer) || '未填写';
}

export function leadMessage(lead) {
  const source = [truncateUtf8(inline(lead.cardName), 150), lead.card?.slice(-10)].filter(Boolean).join(' · ');
  const lines = [
    '名片工具 · 新留言',
    '账号：' + (truncateUtf8(inline(lead.merchantName), 150) || '名片工具'),
    '来源：' + (source || '名片工具'),
    '提交时间：' + wecomDate.format(lead.submittedAt) + '（北京时间）',
  ];
  const intentProducts = Array.isArray(lead.intentProducts) ? lead.intentProducts : [];
  const intentLine = intentProducts.length
    ? '意向款式：' + truncateUtf8(intentProducts.slice(0, 4).map(product => {
      const name = inline(product?.name);
      const sku = inline(product?.sku);
      return name + (sku ? '（' + sku + '）' : '');
    }).filter(Boolean).join('、') + (intentProducts.length > 4 ? '…' : ''), 400)
    : '';
  const questions = Array.isArray(lead.questions)
    ? lead.questions.filter(question => question && typeof question.id === 'string'
      && (lead.questionnaireSchemaVersion !== 2 || question.visible !== false))
    : [];
  const answers = lead.answers && typeof lead.answers === 'object' && !Array.isArray(lead.answers) ? lead.answers : {};
  let budget = MESSAGE_BYTES - Buffer.byteLength(lines.join('\n'), 'utf8') - 1 - (intentLine ? Buffer.byteLength(intentLine, 'utf8') + 1 : 0);
  for (const question of questions) {
    if (budget <= 0) break;
    const label = truncateUtf8(inline(question.title) || '问题', 72);
    const prefix = label + '：';
    const prefixBytes = Buffer.byteLength(prefix, 'utf8');
    if (prefixBytes + 8 > budget) break;
    const value = answerText(answers[question.id]);
    const line = prefix + truncateUtf8(value, Math.min(400, Math.max(4, budget - prefixBytes - 1)));
    const lineBytes = Buffer.byteLength(line, 'utf8');
    if (lineBytes + 1 > budget) break;
    lines.push(line);
    budget -= lineBytes + 1;
  }
  if (intentLine) lines.push(intentLine);
  return truncateUtf8(lines.join('\n'), MESSAGE_BYTES);
}

export function syntheticMessage(groupName, time, mode) {
  if (mode === 'wecom') {
    return [
      '名片工具 · 群通知测试',
      '这是一条测试消息，通道已连通，后续访客新留言将实时推送至此群。',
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


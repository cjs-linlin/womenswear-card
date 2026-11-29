const CARD_PAGE = '/pages/card/index';
const SHARE_IMAGE = '/assets/card-dark.png';

function cardShareMessage(publicCard) {
  const { card, title } = publicCard ?? {};
  const valid = typeof card === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(card);
  return {
    title: valid && typeof title === 'string' && title.trim() ? title : '名片工具',
    path: valid ? `${CARD_PAGE}?card=${encodeURIComponent(card)}` : CARD_PAGE,
    imageUrl: SHARE_IMAGE,
  };
}

function pendingCardShare(publishPromise, onError) {
  const fallback = cardShareMessage();
  return {
    ...fallback,
    promise: Promise.resolve(publishPromise).then(cardShareMessage, error => {
      onError?.(error);
      return fallback;
    }),
  };
}

module.exports = { cardShareMessage, pendingCardShare };

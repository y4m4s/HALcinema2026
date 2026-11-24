let flashMessage = ''

// 画面遷移後に一覧などで1回だけ表示するメッセージ。
export function takeFlashMessage() {
  const message = flashMessage
  flashMessage = ''
  return message
}

export function navigate(path: string, options: { flash?: string } = {}) {
  flashMessage = options.flash ?? ''
  window.history.pushState({}, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
  window.scrollTo(0, 0)
}

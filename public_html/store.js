const CalendarStore = (() => {
  let csrf = '';
  async function request(action, data) {
    let response;
    try {
      response = await fetch(`api.php?action=${action}`, {
        method:data === undefined ? 'GET' : 'POST',
        credentials:'same-origin',
        cache:'no-store',
        headers:data === undefined ? {} : {'Content-Type':'application/json','X-CSRF-Token':csrf},
        body:data === undefined ? undefined : JSON.stringify(data)
      });
    } catch { throw new Error('サーバーに接続できません。入力内容はこの画面に残っています。通信を確認して再試行してください。'); }
    let result;
    try { result = await response.json(); }
    catch { throw new Error('PHPのAPIに接続できません。PHP対応サーバーで起動し、database/README.mdの設置手順をご確認ください。'); }
    if (!response.ok) {
      const error = new Error(result.error || 'サーバー処理に失敗しました。');
      error.status = response.status;
      throw error;
    }
    if (result.csrf) csrf = result.csrf;
    return result;
  }
  return {request};
})();

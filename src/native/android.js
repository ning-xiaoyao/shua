(() => {
  if (!window.XiaotiFileBridge) return;
  let sequence = 0;
  const requests = new Map();

  function request(method, ...args) {
    const id = String(++sequence);
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      window.XiaotiFileBridge[method](id, ...args);
    });
  }

  window.XiaotiNative = {
    _resolve(id, result) {
      const pending = requests.get(id);
      if (!pending) return;
      requests.delete(id);
      if (result && result.error) pending.reject(new Error(result.error));
      else pending.resolve(result);
    },
    /** 打开系统文件选择器，返回 { name, bytes }；用户取消时返回 null。 */
    async openFile() {
      const result = await request('openFile');
      if (!result) return null;
      const binary = atob(result.base64 || '');
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      return { name: result.name || 'question-bank', bytes };
    },
    saveText(filename, type, content) {
      return request('saveText', filename, type, content);
    },
  };
})();

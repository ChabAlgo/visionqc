  async function ensureWritableHandle(handle) {
    if (!handle?.queryPermission) return true;
    let permission = await handle.queryPermission({ mode:'readwrite' });
    if (permission !== 'granted' && handle.requestPermission) permission = await handle.requestPermission({ mode:'readwrite' });
    return permission === 'granted';
  }

  async function uniqueFileName(directory, fileName) {
    const dot = fileName.lastIndexOf('.');
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    const extension = dot > 0 ? fileName.slice(dot) : '';
    let candidate = fileName;
    for (let index = 1; index < 10000; index += 1) {
      try {
        await directory.getFileHandle(candidate, { create:false });
        candidate = base + '_' + index + extension;
      } catch (error) {
        if (error?.name === 'NotFoundError') return candidate;
        throw error;
      }
    }
    throw new Error('제외 폴더에서 사용할 파일 이름을 만들지 못했습니다.');
  }

export { ensureWritableHandle, uniqueFileName };

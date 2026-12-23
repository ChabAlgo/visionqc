  function workspaceStreams(info) {
    return Array.isArray(info?.streams) ? info.streams : [];
  }

  function workspaceTools(info, streamName = '', typePrefix = '') {
    const streams = workspaceStreams(info);
    const selected = streamName ? streams.filter(s => String(s.name) === String(streamName)) : streams;
    const tools = selected.flatMap(s => Array.isArray(s.tools) ? s.tools : []);
    return tools.filter(t => !typePrefix || String(t.type || '').toLowerCase().startsWith(typePrefix.toLowerCase()) || (typePrefix === 'Green' && String(t.type || '').toLowerCase().startsWith('red')));
  }

export { workspaceStreams, workspaceTools };

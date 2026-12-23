  function runtimeSignaturePath(path) {
    return String(path || '').trim().replace(/\//g, '\\').replace(/[\\/]+$/g, '').toUpperCase();
  }

  function simulationRuntimeSignature(request) {
    const mode = String(request?.mode || 'green').trim().toLowerCase();
    const options = mode === 'green' ? request?.green || {} : request?.blue || {};
    let signature = `${mode}|${options.useGpu ? 'True' : 'False'}|${String(options.gpuDevices || '')}`;
    signature += `|P:${request?.parallelPositions ? 'True' : 'False'}|A:${request?.autoDistributeGpu ? 'True' : 'False'}`;
    signature += `|D:${mode === 'green' && options.detailedDiagnostics !== false ? 'True' : 'False'}|M:${mode === 'green' && options.disableOptimizedGpuMemory ? 'True' : 'False'}`;
    const positions = Array.isArray(request?.positions) ? [...request.positions] : [];
    positions.sort((left, right) => {
      const a = String(left?.key || '').toUpperCase(), b = String(right?.key || '').toUpperCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
    positions.forEach((position) => {
      signature += `|${String(position?.key || '')}`;
      if (mode !== 'blue') signature += `|G:${runtimeSignaturePath(position?.greenWorkspacePath)}`;
      if (mode !== 'green') signature += `|B:${runtimeSignaturePath(position?.blueWorkspacePath)}`;
    });
    return signature;
  }

  function simulationRuntimeControlSignature(request) {
    const mode = String(request?.mode || 'green').trim().toLowerCase();
    const options = mode === 'green' ? request?.green || {} : request?.blue || {};
    return `${options.useGpu ? 'True' : 'False'}|${String(options.gpuDevices || '')}|D:${mode === 'green' && options.detailedDiagnostics !== false ? 'True' : 'False'}|M:${mode === 'green' && options.disableOptimizedGpuMemory ? 'True' : 'False'}|P:${request?.parallelPositions ? 'True' : 'False'}|A:${request?.autoDistributeGpu ? 'True' : 'False'}`;
  }

  function simulationGreenWorkspaceSignature(request) {
    const positions = Array.isArray(request?.positions) ? [...request.positions] : [];
    positions.sort((left, right) => {
      const a = String(left?.key || '').toUpperCase(), b = String(right?.key || '').toUpperCase();
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return positions.map((position) => `|${String(position?.key || '')}|G:${runtimeSignaturePath(position?.greenWorkspacePath)}`).join('');
  }

export {
  simulationGreenWorkspaceSignature,
  simulationRuntimeControlSignature,
  simulationRuntimeSignature
};

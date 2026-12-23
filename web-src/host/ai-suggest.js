import { agentFetch } from "../platform/agent.js";
import { showToast } from "../app/shell.js";
import { buildSimulationRequest } from "../simulation/request.js";
import { cloneSimulation } from "../simulation/form.js";
  // 기존 이미지 분류 화면의 AI SUGGEST 버튼은 번들 안에서 Gemini SDK를 호출한다.
  // 이 브리지는 그 요청만 가로채 현재 Runtime File Load로 준비된 Green Tool 검사로 전환한다.
  // 따라서 API Key/외부 인터넷을 사용하지 않으며, 기존 분류 UI의 결과 반영 방식은 유지한다.
  function installLegacyAiSuggestRuntimeBridge() {
    window.__VISIONQC_V471_AI_SUGGEST_BRIDGE__ = true;
    globalThis.__VISIONQC_LOCAL_AI_SUGGEST__ = async (imageBase64, fileName) => {
      try {
        const request = buildLoadedRuntimeAiSuggestRequest({ data:imageBase64, mimeType:'image/jpeg' },
          'Analyze this manufacturing image (file: ' + fileName + ') for quality');
        const data = await agentFetch('/api/classification/inspect-upload', {
          method:'POST', timeout:300000, body:request,
          timeoutMessage:'AI SUGGEST Runtime 검사가 5분을 초과했습니다.'
        });
        if (!data?.ok) throw new Error(data?.error || 'AI SUGGEST Runtime 검사 실패');
        const suggestion = legacySuggestionFromRuntimeRecord(data.record || {}, data.position || '');
        showToast('AI SUGGEST Runtime 검사 완료: ' + (data.position || '-') + ' · ' + suggestion.status);
        return suggestion;
      } catch (error) {
        showToast('AI SUGGEST Runtime 검사 실패: ' + (error.message || error), true);
        return null; // Keep classification unchanged on failed inference.
      }
    };
  }

  function buildLoadedRuntimeAiSuggestRequest(inlineData, prompt) {
    const request = buildSimulationRequest();
    if (request.mode === 'blue') throw new Error('AI SUGGEST는 Green Tool 검사입니다. Green 또는 Integrated 모드로 Runtime File Load를 먼저 실행하세요.');
    if (!request.positions?.length) throw new Error('AI SUGGEST에 사용할 활성 Position이 없습니다.');
    request.mode = 'green'; // AI Suggest analyzes the selected image directly, without Blue cropping.
    request.green = cloneSimulation(request.green || {});
    request.green.heatmapImageSave = true;
    request.imageBase64 = String(inlineData.data || '');
    request.mimeType = String(inlineData.mimeType || 'image/png');
    const fileName = /file:\s*(.*?)\s*\)\s*for quality/i.exec(prompt || '')?.[1];
    request.fileName = String(fileName || `classification-${Date.now()}.png`).trim();
    return request;
  }

  function legacySuggestionFromRuntimeRecord(record, position) {
    const tools = Object.values(record?.tools || record?.Tools || {});
    const ngTools = tools.filter((tool) => String(tool?.result ?? tool?.Result ?? '').toUpperCase() === 'NG');
    const total = String(record?.totalResult ?? record?.TotalResult ?? '').toUpperCase();
    if (!['OK','NG'].includes(total) || !tools.length || tools.some(tool => !['OK','NG'].includes(String(tool?.result ?? tool?.Result ?? '').toUpperCase())))
      throw new Error('검사 결과가 불완전합니다. ERROR를 OK로 분류하지 않습니다.');
    const status = runtimeLegacyStatus(record?.judgement ?? record?.Judgement, ngTools);
    const scores = ngTools.map((tool) => Number(tool?.score ?? tool?.Score)).filter(Number.isFinite);
    const confidence = scores.length ? Math.max(...scores) : (String(record?.totalResult ?? record?.TotalResult ?? '').toUpperCase() === 'OK' ? 1 : 0);
    const summary = ngTools.map((tool) => `${tool?.tool ?? tool?.Tool}: ${Number(tool?.score ?? tool?.Score).toFixed?.(4) || '-'}`).join(', ');
    return { status, reason:`${position || record?.position || record?.Position || 'Green Tool'} Runtime 검사${summary ? ` · ${summary}` : ''}`, confidence, regions:[] };
  }

  function runtimeLegacyStatus(judgement, ngTools) {
    if (!ngTools.length) return 'OK';
    const text = [judgement, ...ngTools.map((tool) => tool?.tool ?? tool?.Tool ?? '')].join(' ').toUpperCase();
    if (text.includes('CRACK')) return 'CRACK';
    if (text.includes('FOIL') || text.includes('DAMAGE')) return 'FOIL_DAMAGE';
    if (text.includes('WELD')) return 'MAIN_WELDING';
    if (text.includes('TAB')) return 'NO_TAB';
    if (text.includes('SPATTER')) return 'SPATTER';
    if (text.includes('TRIM')) return 'TRIMMING';
    return 'ETC';
  }

export { installLegacyAiSuggestRuntimeBridge };

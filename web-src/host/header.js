import { $, $$ } from "../shared/format.js";
import { VERSION } from "../app/config.js";
import { showToast } from "../app/shell.js";
import { attachHorizontalWheel } from "../app/actions.js";
  function patchReactHeader() {
    const header = $('#root > div > header');
    if (!header) return;
    header.classList.add('vq43-host-header');
    const children = Array.from(header.children);
    if (children[0]) children[0].classList.add('vq43-brand');
    if (children[1]) children[1].classList.add('vq43-stats');
    if (children[2]) children[2].classList.add('vq43-actions');
    if (children[0] && !children[0].querySelector('.vq43-brand-display')) {
      const brand = document.createElement('div');
      brand.className = 'vq43-brand-display';
      brand.innerHTML = `<strong>VisionQC</strong><img src="./assets/toptec-logo.png" alt="TOPTEC"><small>INSPECTION TERMINAL V${VERSION}</small>`;
      children[0].appendChild(brand);
    }
    // React 원본 브랜드는 유지하되 표시만 custom brand로 교체합니다.
    // Chrome 프로필별 저장 상태와 React 재렌더 타이밍 차이로 중복 문구가 생길 수 있어,
    // 브랜드 표시는 CSS 가상 요소로 고정 렌더링합니다.
    const actionArea = children[2];
    if (actionArea) {
      actionArea.classList.add('vq43-actions-grid');
      const hiddenLegacyButtons = [];
      Array.from(actionArea.querySelectorAll('button')).forEach((button) => {
        const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
        if (/^(Load Labels|Save Labels)$/i.test(label)) {
          button.classList.add('vq43-hidden-legacy-label-button');
          hiddenLegacyButtons.push(button);
        }
      });
      const legacyDivider = hiddenLegacyButtons[0]?.previousElementSibling;
      if (legacyDivider && legacyDivider.tagName === 'DIV') legacyDivider.classList.add('vq43-hidden-legacy-label-button');

      let resetButton = $('#vq43-reset-labels');
      if (!resetButton) {
        resetButton = document.createElement('button');
        resetButton.id = 'vq43-reset-labels';
        resetButton.type = 'button';
        resetButton.className = 'vq43-reset-labels';
        resetButton.innerHTML = '<span aria-hidden="true">↺</span><span>Label Reset</span>';
        resetButton.title = '현재 불러온 모든 이미지의 분류 라벨을 초기화합니다.';
        const zipButton = Array.from(actionArea.querySelectorAll('button')).find((button) => /^(ZIP)$/i.test((button.textContent || '').trim()));
        actionArea.insertBefore(resetButton, zipButton || null);
        resetButton.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          const confirmed = window.confirm('정말 모든 이미지의 라벨을 리셋하시겠습니까?\n\n이 작업은 되돌릴 수 없습니다.');
          if (!confirmed) return;
          window.dispatchEvent(new CustomEvent('visionqc:reset-labels'));
          showToast('모든 이미지 라벨을 초기화했습니다.');
        });
      }

      if (!$('#vq43-export-label-cells')) {
        const button = document.createElement('button'); button.id = 'vq43-export-label-cells';
        button.type = 'button'; button.className = 'vq43-btn'; button.textContent = 'Cell ID Excel';
        button.title = '현재 라벨링한 Cell ID를 라벨별 시트로 저장합니다. 이미지는 복사하거나 이동하지 않습니다.';
        button.onclick = event => { event.stopPropagation(); window.dispatchEvent(new CustomEvent('visionqc:export-label-cells')); };
        actionArea.appendChild(button);
      }

      // 상단 버튼을 2줄 고정 구조로 배치하기 위한 역할 지정
      Array.from(actionArea.querySelectorAll('button, label')).forEach((control) => {
        const label = (control.textContent || '').replace(/\s+/g, ' ').trim();
        control.removeAttribute('data-vq-header-role');
        if (/^Input Cell ID/i.test(label)) control.dataset.vqHeaderRole = 'input';
        else if (/^Load Folder/i.test(label)) control.dataset.vqHeaderRole = 'folder';
        else if (/^Load Files/i.test(label)) control.dataset.vqHeaderRole = 'files';
        else if (/Label Reset/i.test(label)) control.dataset.vqHeaderRole = 'reset';
        else if (/^ZIP$/i.test(label)) control.dataset.vqHeaderRole = 'zip';
        else if (/^Organize Folder/i.test(label)) control.dataset.vqHeaderRole = 'organize';
        else if (/^Export Folder/i.test(label)) control.dataset.vqHeaderRole = 'export';
        else if (/^Cell ID Excel/i.test(label)) control.dataset.vqHeaderRole = 'cells';
      });
    }
    document.title = `VisionQC DirectExport v${VERSION}`;
    attachHorizontalWheel(children[1]);
    attachHorizontalWheel(children[2]);

    // 상단 Header에 이미 있는 Organize Folder와 중복되는 분류 하단 버튼만 숨깁니다.
    $$('#root > div > main button').forEach((button) => {
      const label = (button.textContent || '').replace(/\s+/g, ' ').trim();
      button.classList.toggle('vq43-hidden-duplicate-organize', /^Organize Folder$/i.test(label));
    });
  }

export { patchReactHeader };

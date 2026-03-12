/* ============================================================
   HUGH Tiling – App Script
   ============================================================ */

/* ── Mobile Nav Toggle ── */
const navToggle = document.getElementById('navToggle');
const navMenu   = document.getElementById('navMenu');

navToggle.addEventListener('click', () => {
  navMenu.classList.toggle('open');
});

/* Close nav when a link is clicked (mobile) */
navMenu.querySelectorAll('.nav-link').forEach(link => {
  link.addEventListener('click', () => {
    navMenu.classList.remove('open');
  });
});

/* ── Calculator ── */
function calculate() {
  const width      = parseFloat(document.getElementById('calcWidth').value);
  const height     = parseFloat(document.getElementById('calcHeight').value);
  const productKey = document.getElementById('calcProduct').value;
  const extra      = parseInt(document.querySelector('input[name="extra"]:checked').value, 10);
  const resultEl   = document.getElementById('calcResult');

  if (!width || width <= 0 || !height || height <= 0) {
    showError(resultEl, '가로·세로 길이를 올바르게 입력해주세요.');
    return;
  }
  if (!productKey) {
    showError(resultEl, '제품을 선택해주세요.');
    return;
  }

  const products = {
    'metro-300':      { name: 'Metro Gloss White 300×300',       price: 80  },
    'timber-300x600': { name: 'Timber Look Warm Oak 300×600',    price: 80  },
    'concrete-600':   { name: 'Concrete Effect Graphite 600×600', price: 80  },
    'crazy-paving':   { name: 'Natural Bluestone Crazy Paving',  price: 250 },
  };

  const selected     = products[productKey];
  const baseArea     = width * height;
  const totalArea    = baseArea * (1 + extra / 100);
  const materialCost = Math.ceil(totalArea * selected.price);
  const laborCost    = Math.ceil(baseArea * 40); // Average labour cost $40/m²
  const totalCost    = materialCost + laborCost;

  resultEl.innerHTML = `
    <div class="result-output">
      <p class="result-title">견적 결과 (예상)</p>
      <div class="result-row">
        <span>기본 면적</span>
        <span>${baseArea.toFixed(2)} m²</span>
      </div>
      <div class="result-row">
        <span>여유분 포함 면적</span>
        <span>${totalArea.toFixed(2)} m² (+${extra}%)</span>
      </div>
      <div class="result-row">
        <span>선택 제품</span>
        <span>${selected.name}</span>
      </div>
      <div class="result-row">
        <span>자재비</span>
        <span>$${materialCost.toLocaleString()}</span>
      </div>
      <div class="result-row">
        <span>시공비 (예상)</span>
        <span>$${laborCost.toLocaleString()}</span>
      </div>
      <div class="result-total">
        <div class="result-total-label">총 예상 견적</div>
        <div class="result-total-value">$${totalCost.toLocaleString()}</div>
      </div>
      <p class="result-note">※ 시공비는 현장 상황에 따라 변동될 수 있습니다.<br/>정확한 견적은 전문가 상담을 통해 확인하세요.</p>
    </div>
  `;
}

function showError(el, msg) {
  el.innerHTML = `
    <div class="result-placeholder">
      <svg width="44" height="44" viewBox="0 0 44 44" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="22" cy="22" r="20" stroke="#FCA5A5" stroke-width="1.5"/>
        <path d="M22 14V23" stroke="#EF4444" stroke-width="2" stroke-linecap="round"/>
        <circle cx="22" cy="29" r="1.2" fill="#EF4444"/>
      </svg>
      <p style="color:#EF4444;">${msg}</p>
    </div>
  `;
}

/* ── Contact Form Submit ── */
function submitForm(e) {
  e.preventDefault();
  const name    = document.getElementById('name').value.trim();
  const phone   = document.getElementById('phone').value.trim();
  const message = document.getElementById('message').value.trim();

  if (!name || !phone || !message) {
    alert('모든 항목을 입력해주세요.');
    return;
  }

  // Simulate submission (replace with real API call)
  const btn = e.target.querySelector('button[type="submit"]');
  btn.textContent = '전송 중...';
  btn.disabled = true;

  setTimeout(() => {
    btn.textContent = '문의 보내기';
    btn.disabled = false;
    e.target.reset();
    alert(`${name}님, 문의가 접수되었습니다!\n빠른 시간 안에 연락드리겠습니다.`);
  }, 1200);
}

/* ── Smooth active nav on scroll ── */
const sections = document.querySelectorAll('section[id]');
const navLinks  = document.querySelectorAll('.nav-link');

window.addEventListener('scroll', () => {
  const scrollY = window.scrollY + 100;
  sections.forEach(sec => {
    if (scrollY >= sec.offsetTop && scrollY < sec.offsetTop + sec.offsetHeight) {
      navLinks.forEach(link => {
        link.classList.toggle('active', link.getAttribute('href') === `#${sec.id}`);
      });
    }
  });
});

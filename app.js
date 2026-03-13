/* ============================================================
   HUGH Tiling – App Script
   ============================================================ */

/* ══════════════════════════════════════════════════════════════
   PRODUCT DATA
   ──────────────────────────────────────────────────────────────
   To add, remove, or update a product, edit ONLY this array.
   Fields:
     id        — unique key used by the calculator
     category  — displayed above the product name
     name      — product title
     desc      — product description paragraph
     tags      — array of feature tags (max ~4 recommended)
     price     — supply price per m² in AUD
     badge     — text shown on the image badge
     badgeType — controls badge colour: 'new' | 'best' | 'eco'
     imgClass  — CSS class for the product image placeholder
     featured  — if true, the card gets a highlight border
   ══════════════════════════════════════════════════════════════ */
const PRODUCTS = [
  {
    id:        'metro-300',
    category:  'Porcelain Tile',
    name:      'Metro Gloss White 300×300',
    desc:      "A timeless classic for kitchens and bathrooms. Crisp gloss-white finish with a smooth surface — one of Australia's best-selling formats for splashbacks and feature walls.",
    tags:      ['Non-Slip', 'Water Resistant', 'Indoor/Outdoor'],
    price:     80,
    badge:     'NEW',
    badgeType: 'new',
    imgClass:  'product-img--1',
    featured:  false,
  },
  {
    id:        'timber-300x600',
    category:  'Porcelain Tile',
    name:      'Timber Look Warm Oak 300×600',
    desc:      "Australia's favourite wood-effect tile. Realistic oak-grain texture with the durability of porcelain — perfect for living areas, kitchens, and wet areas.",
    tags:      ['Anti-Bacterial', 'Low Absorption', 'Slip Resistant'],
    price:     80,
    badge:     'BEST',
    badgeType: 'best',
    imgClass:  'product-img--2',
    featured:  true,
  },
  {
    id:        'concrete-600',
    category:  'Porcelain Tile',
    name:      'Concrete Effect Graphite 600×600',
    desc:      'On-trend large-format concrete-look tile in a striking graphite tone. Rectified edges ensure seamless grout lines for a modern, industrial aesthetic.',
    tags:      ['Rectified', 'Anti-Slip', 'Indoor/Outdoor'],
    price:     80,
    badge:     'HOT',
    badgeType: 'new',
    imgClass:  'product-img--3',
    featured:  false,
  },
  {
    id:        'crazy-paving',
    category:  'Natural Stone',
    name:      'Natural Bluestone Crazy Paving',
    desc:      'Authentic Australian bluestone in a classic crazy paving layout. Ideal for driveways, pool surrounds, and garden paths — a true staple of Australian outdoor living.',
    tags:      ['Natural Stone', 'Frost Resistant', 'Slip Resistant'],
    price:     250,
    badge:     'NATURAL',
    badgeType: 'eco',
    imgClass:  'product-img--4',
    featured:  false,
  },
];

/* ══════════════════════════════════════════════════════════════
   TAB NAVIGATION
   ══════════════════════════════════════════════════════════════ */
function initTabs() {
  const tabBtns   = document.querySelectorAll('.tab-btn');
  const tabPanels = document.querySelectorAll('.tab-panel');

  tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      tabBtns.forEach(b   => b.classList.remove('active'));
      tabPanels.forEach(p => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`)?.classList.add('active');
    });
  });

  // Header "Contact Us" CTA → jumps to the Contact tab
  document.getElementById('headerContactBtn')?.addEventListener('click', (e) => {
    e.preventDefault();
    document.querySelector('[data-tab="contact"]')?.click();
  });
}

/* ══════════════════════════════════════════════════════════════
   RENDER PRODUCTS — builds cards from PRODUCTS array
   ══════════════════════════════════════════════════════════════ */
function renderProducts() {
  const grid = document.getElementById('productsGrid');
  if (!grid) return;

  grid.innerHTML = PRODUCTS.map(p => `
    <article class="product-card${p.featured ? ' product-card--featured' : ''}">
      <div class="product-img-wrap">
        <div class="product-img ${p.imgClass}"></div>
        <span class="product-badge product-badge--${p.badgeType}">${p.badge}</span>
      </div>
      <div class="product-body">
        <p class="product-category">${p.category}</p>
        <h3 class="product-name">${p.name}</h3>
        <p class="product-desc">${p.desc}</p>
        <div class="product-tags">
          ${p.tags.map(t => `<span class="tag">${t}</span>`).join('')}
        </div>
        <div class="product-footer">
          <div class="product-price">
            <span class="price-label">Supply Price</span>
            <span class="price-value">$${p.price}<small>/m²</small></span>
          </div>
          <button
            class="btn-sm btn-sm--primary"
            onclick="document.querySelector('[data-tab=\\'calculator\\']').click()">
            견적 계산
          </button>
        </div>
      </div>
    </article>
  `).join('');
}

/* ══════════════════════════════════════════════════════════════
   POPULATE CALCULATOR SELECT — keeps options in sync with PRODUCTS
   ══════════════════════════════════════════════════════════════ */
function populateCalcSelect() {
  const sel = document.getElementById('calcProduct');
  if (!sel) return;
  sel.innerHTML =
    '<option value="">-- 제품을 선택하세요 --</option>' +
    PRODUCTS.map(p => `<option value="${p.id}">${p.name} ($${p.price}/m²)</option>`).join('');
}

/* ══════════════════════════════════════════════════════════════
   CALCULATOR
   ══════════════════════════════════════════════════════════════ */
function calculate() {
  const width      = parseFloat(document.getElementById('calcWidth').value);
  const height     = parseFloat(document.getElementById('calcHeight').value);
  const productKey = document.getElementById('calcProduct').value;
  const extra      = parseInt(document.querySelector('input[name="extra"]:checked').value, 10);
  const resultEl   = document.getElementById('calcResult');

  if (!width || width <= 0 || !height || height <= 0) {
    showCalcError(resultEl, '가로·세로 길이를 올바르게 입력해주세요.');
    return;
  }
  if (!productKey) {
    showCalcError(resultEl, '제품을 선택해주세요.');
    return;
  }

  const productMap   = Object.fromEntries(PRODUCTS.map(p => [p.id, p]));
  const selected     = productMap[productKey];
  const baseArea     = width * height;
  const totalArea    = baseArea * (1 + extra / 100);
  const materialCost = Math.ceil(totalArea * selected.price);
  const laborCost    = Math.ceil(baseArea * 40);   // avg labour $40/m²
  const totalCost    = materialCost + laborCost;

  resultEl.innerHTML = `
    <div class="result-output">
      <p class="result-title">견적 결과 (예상)</p>
      <div class="result-row"><span>기본 면적</span><span>${baseArea.toFixed(2)} m²</span></div>
      <div class="result-row"><span>여유분 포함 면적</span><span>${totalArea.toFixed(2)} m² (+${extra}%)</span></div>
      <div class="result-row"><span>선택 제품</span><span>${selected.name}</span></div>
      <div class="result-row"><span>자재비</span><span>$${materialCost.toLocaleString()}</span></div>
      <div class="result-row"><span>시공비 (예상)</span><span>$${laborCost.toLocaleString()}</span></div>
      <div class="result-total">
        <div class="result-total-label">총 예상 견적</div>
        <div class="result-total-value">$${totalCost.toLocaleString()}</div>
      </div>
      <p class="result-note">※ 시공비는 현장 상황에 따라 변동될 수 있습니다.<br/>정확한 견적은 전문가 상담을 통해 확인하세요.</p>
    </div>
  `;
}

function showCalcError(el, msg) {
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

/* ══════════════════════════════════════════════════════════════
   CONTACT FORM SUBMIT
   ══════════════════════════════════════════════════════════════ */
function submitForm(e) {
  e.preventDefault();
  const name    = document.getElementById('ctName').value.trim();
  const phone   = document.getElementById('ctPhone').value.trim();
  const message = document.getElementById('ctMessage').value.trim();

  if (!name || !phone || !message) {
    alert('모든 항목을 입력해주세요.');
    return;
  }

  const btn = e.target.querySelector('button[type="submit"]');
  btn.textContent = '전송 중...';
  btn.disabled    = true;

  setTimeout(() => {
    btn.textContent = '문의 보내기';
    btn.disabled    = false;
    e.target.reset();
    alert(`${name}님, 문의가 접수되었습니다!\n빠른 시간 안에 연락드리겠습니다.`);
  }, 1200);
}

/* ══════════════════════════════════════════════════════════════
   BOOT — run on page load
   ══════════════════════════════════════════════════════════════ */
initTabs();
renderProducts();
populateCalcSelect();

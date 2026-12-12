// treemap.js — squarified treemap, the "why is it big" picture. No dependencies.
(function (root) {
  var N = (root.NCDU = root.NCDU || {});
  var NS = 'http://www.w3.org/2000/svg';

  // items: [{label, value, path}] → laid out in a W×H box, largest first
  function layout(items, W, H) {
    var list = items.filter(function (i) { return i.value > 0; }).slice().sort(function (a, b) { return b.value - a.value; });
    var total = list.reduce(function (s, i) { return s + i.value; }, 0) || 1;
    var out = [];
    var x = 0, y = 0, w = W, h = H;

    function worst(row, side) {
      var sum = row.reduce(function (s, r) { return s + r.area; }, 0);
      var max = Math.max.apply(null, row.map(function (r) { return r.area; }));
      var min = Math.min.apply(null, row.map(function (r) { return r.area; }));
      return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min));
    }

    var i = 0;
    while (i < list.length && w > 0.5 && h > 0.5) {
      var vertical = w >= h;
      var side = vertical ? h : w;
      var row = [], scale = (vertical ? w : h) / total;
      // remaining area budget in this strip
      var rowSum = 0;
      while (i < list.length) {
        var cand = list[i];
        cand.area = (cand.value / total) * w * h;
        if (row.length && worst(row.concat([cand]), side) > worst(row, side)) break;
        row.push(cand); rowSum += cand.area; i++;
      }
      var strip = (vertical ? w : h) * (rowSum / (w * h));
      var off = 0;
      row.forEach(function (r) {
        var len = r.area / (strip || 1);
        if (vertical) out.push({ item: r, x: x, y: y + off, w: strip, h: len });
        else out.push({ item: r, x: x + off, y: y, w: len, h: strip });
        off += len;
      });
      if (vertical) { x += strip; w -= strip; } else { y += strip; h -= strip; }
      total -= row.reduce(function (s, r) { return s + r.value; }, 0);
      if (total < 1) break;
    }
    return out;
  }

  function render(items, opts) {
    opts = opts || {};
    var W = opts.width || 640, H = opts.height || 320;
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('class', 'treemap');
    var max = items.reduce(function (m, i) { return Math.max(m, i.value); }, 1);
    layout(items, W, H).forEach(function (c) {
      var g = document.createElementNS(NS, 'g');
      var r = document.createElementNS(NS, 'rect');
      r.setAttribute('x', c.x.toFixed(1)); r.setAttribute('y', c.y.toFixed(1));
      r.setAttribute('width', Math.max(0, c.w - 1).toFixed(1)); r.setAttribute('height', Math.max(0, c.h - 1).toFixed(1));
      var t = 1 - Math.log(1 + c.item.value) / Math.log(1 + max);
      r.setAttribute('fill', 'hsl(212 18% ' + (78 - 46 * t).toFixed(0) + '%)');
      r.setAttribute('rx', 2);
      g.appendChild(r);
      var title = document.createElementNS(NS, 'title');
      title.textContent = c.item.label + ' — ' + N.fmt.bytes(c.item.value);
      g.appendChild(title);
      if (c.w > 54 && c.h > 18) {
        var tx = document.createElementNS(NS, 'text');
        tx.setAttribute('x', (c.x + 4).toFixed(1)); tx.setAttribute('y', (c.y + 13).toFixed(1));
        tx.setAttribute('class', 'tm-label');
        tx.textContent = c.item.label.length > Math.floor(c.w / 6.5) ? c.item.label.slice(0, Math.max(3, Math.floor(c.w / 6.5))) + '…' : c.item.label;
        g.appendChild(tx);
      }
      if (opts.onPick) {
        g.style.cursor = 'pointer';
        g.addEventListener('click', function () { opts.onPick(c.item.path); });
      }
      svg.appendChild(g);
    });
    return svg;
  }

  N.treemap = { render: render, layout: layout };
})(window);

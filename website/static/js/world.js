// These examples run locally and never send visitor data to a provider.
(() => {
  for (const story of document.querySelectorAll('[data-story]')) {
    const buttons = [...story.querySelectorAll('[data-choice]')];
    const stages = story.querySelectorAll('[data-stage], [data-case-code]');
    const select = (button) => {
      for (const choice of buttons) {
        choice.setAttribute('aria-pressed', String(choice === button));
      }
      for (const stage of stages) {
        const index = stage.dataset.stage ?? stage.dataset.caseCode;
        stage.hidden = index !== button.dataset.choice;
      }
    };
    for (const [i, button] of buttons.entries()) {
      button.addEventListener('click', () => select(button));
      button.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        const offset = event.key === 'ArrowLeft' ? -1 : 1;
        const next = buttons[(i + offset + buttons.length) % buttons.length];
        select(next);
        next.focus();
      });
    }
    const showLinkedCase = () => {
      const target = buttons.find(
        (button) => button.id && `#${button.id}` === location.hash
      );
      if (target) select(target);
    };
    showLinkedCase();
    window.addEventListener('hashchange', showLinkedCase);
  }

  for (const story of document.querySelectorAll('[data-return-story]')) {
    const policy = story.querySelector('[data-return-window]');
    if (!policy) continue;
    const updatePolicy = () => {
      const limit = Number(policy.querySelector('input:checked').value);
      for (const result of story.querySelectorAll('[data-return-days]')) {
        const eligible = Number(result.dataset.returnDays) <= limit;
        const stage = result.closest('[data-stage]');
        result.textContent = `${eligible ? 'Within' : 'Past'} the ${limit}-day limit`;
        stage.querySelector('[data-return-offer]').hidden = !eligible;
        stage.querySelector('[data-return-review]').hidden = eligible;
      }
    };
    policy.addEventListener('change', updatePolicy);
    updatePolicy();
  }

  const replay = document.querySelector('[data-replay]');
  if (replay) {
    const showPolicy = () => {
      const index = replay.querySelector('input:checked').value;
      for (const panel of replay.querySelectorAll('[data-policy]')) {
        panel.hidden = panel.dataset.policy !== index;
      }
    };
    replay.addEventListener('change', showPolicy);
    showPolicy();
  }

  const specialist = document.querySelector('[data-specialist]');
  if (specialist) {
    const story = specialist.closest('[data-story]');
    const showRoles = () => {
      for (const role of story.querySelectorAll('[data-with]'))
        role.hidden = !specialist.checked;
      for (const role of story.querySelectorAll('[data-without]'))
        role.hidden = specialist.checked;
    };
    specialist.addEventListener('change', showRoles);
    showRoles();
  }

  const literal = document.querySelector(
    '#example-code [data-example-literal]'
  );
  const evidence = document.querySelector('[data-evidence]');
  if (evidence) {
    const cutoff = evidence.querySelector('input');
    const score = Number(evidence.querySelector('[data-score]').textContent);
    const update = () => {
      const value = cutoff.valueAsNumber;
      const flag = score >= value;
      evidence.querySelector('output').value = `${value}%`;
      cutoff.setAttribute('aria-valuetext', `${value}%`);
      literal.textContent = (value / 100).toFixed(2);
      evidence.querySelector('[data-verdict]').textContent = flag
        ? 'Flag damage'
        : 'Send to a person';
      evidence.querySelector('[data-reason]').textContent =
        `${score}% ${flag ? 'meets' : 'is below'} your ${value}% cutoff.`;
    };
    cutoff.addEventListener('input', update);
    update();
  }

  const lab = document.querySelector('[data-ticket-lab]');
  if (lab) {
    const input = lab.querySelector('[data-ticket-input]');
    const samples = lab.querySelectorAll('[data-ticket-message]');
    const output = lab.querySelector('[data-ticket-result]');
    const provider = lab.querySelector('[data-example-provider]');

    // A deterministic preview. Only the copied program contacts a model.
    function preview(message) {
      if (!message.trim()) return 'Enter a customer message.';
      const match = message.match(
        /(?:\border\s*(?:number|no\.?|id)?\s*[:#-]?\s*|#\s*)(\d+)\b/i
      );
      const id = Number(match?.[1]);
      const damaged =
        /\b(crack(ed)?|broke[n]?|damag(e|ed)|shattered|crushed|defective|torn|dent(ed)?|scratched)\b/i;
      const late =
        /\b(delay(ed)?|late|overdue|still waiting|not arrived|hasn['’]t arrived|where['’]s|where is)\b/i;
      const issue = damaged.test(message)
        ? 'damage'
        : late.test(message)
          ? 'delay'
          : 'other';
      return JSON.stringify(
        { orderId: Number.isSafeInteger(id) ? id : undefined, issue },
        null,
        2
      );
    }

    // Work from the original highlighted tokens. Treat edits as text, including
    // quotes, newlines, and anything that resembles a provider or key name.
    const tokens = [];
    for (const code of lab.querySelectorAll(
      '[data-home-example="complete"] pre code'
    )) {
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (
          node.data.includes(input.defaultValue) ||
          /openai|OPENAI_API_KEY/.test(node.data)
        ) {
          tokens.push({ node, template: node.data });
        }
      }
    }

    function updateLab() {
      const option = provider.selectedOptions[0];
      const message = input.value;
      const literal = JSON.stringify(
        message.replace(/(?![\n\t])\p{Cc}/gu, ' ')
      ).slice(1, -1);
      for (const { node, template } of tokens) {
        node.data = template
          .replace('openai', provider.value)
          .replace('OPENAI_API_KEY', option.dataset.key)
          .replace(input.defaultValue, () => literal);
      }
      for (const label of lab.querySelectorAll('[data-provider-name]')) {
        label.textContent = option.text;
      }
      lab.querySelector('[data-provider-key]').textContent = option.dataset.key;
      for (const button of samples) {
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.ticketMessage === message)
        );
      }
      const result = preview(message);
      if (output.textContent !== result) output.textContent = result;
    }

    for (const button of samples) {
      button.addEventListener('click', () => {
        input.value = button.dataset.ticketMessage;
        updateLab();
      });
    }
    input.addEventListener('input', updateLab);
    provider.addEventListener('change', updateLab);
    updateLab();
  }

  const exercise = document.querySelector('[data-eval]');
  if (!exercise) return;
  const rows = exercise.querySelectorAll('[data-day]');
  function score() {
    const rule = exercise.querySelector('[data-rule]:checked');
    if (literal) literal.textContent = rule.labels[0].textContent.trim();
    let correct = 0;
    for (const row of rows) {
      const meetsDeadline = Number(row.dataset.day) < 5;
      const offer = rule.value === 'first' || meetsDeadline;
      const passed = offer === meetsDeadline;
      row.cells[1].textContent = offer ? 'Offer' : 'Decline';
      row.cells[2].textContent = passed ? 'Pass' : 'Too late';
      row.dataset.passed = String(passed);
      if (passed) correct++;
    }
    exercise.querySelector('output').textContent =
      `${correct} of ${rows.length} correct`;
  }
  exercise.addEventListener('change', score);
  score();
})();

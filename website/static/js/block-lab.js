// These exercises use only the sample data on the page.
(() => {
  // The training page also compares attempts on one ticket.
  function showTrainingRewards(group) {
    const input = group.querySelector('#correct-attempts');
    const count = group.querySelector('[data-count]');
    const result = group.querySelector('[data-lab-result]');
    const rows = [...group.querySelectorAll('[data-alternative]')];
    function update() {
      const correct = input.valueAsNumber;
      const mean = correct / rows.length;
      count.value = `${correct} of ${rows.length}`;
      input.setAttribute('aria-valuetext', `${count.value} correct`);
      rows.forEach((row, i) => {
        const reward = Number(i < correct);
        const advantage = reward - mean;
        const [label, score, delta] = row.children;
        label.textContent = reward ? 'damage' : row.dataset.alternative;
        score.textContent = String(reward);
        delta.textContent = (advantage > 0 ? '+' : '') + advantage.toFixed(2);
        delta.classList.toggle('lab-test', advantage < 0);
      });
      const lesson =
        correct === 0
          ? 'All four missed. Ax skips this group. Check the grader, then try an easier case or teach from a verified reply.'
          : correct === rows.length
            ? 'All four passed. Ax skips this group. Try a harder training ticket.'
            : 'Some attempts outperform others. This group can contribute to a training update.';
      result.value = `Mean reward ${mean.toFixed(2)}. ${lesson}`;
    }
    input.addEventListener('input', update);
    update();
  }
  const group = document.querySelector('[data-reward-group]');
  if (group) showTrainingRewards(group);

  const lab = document.querySelector('[data-lab]');
  if (!lab) return;
  const find = (selector) => lab.querySelector(selector);
  const all = (selector) => [...lab.querySelectorAll(selector)];
  const input = find('[data-lab-input]');
  const reading = find('[data-reading]');
  const result = find('[data-lab-result]');

  const lessons = {
    evaluation() {
      const before = input.value !== 'always';
      const by = input.value !== 'strict';
      find('[data-before]').textContent = before
        ? 'Pass · declined'
        : 'Fail · offered Friday';
      find('[data-by]').textContent = by
        ? 'Pass · offered Friday'
        : 'Fail · declined';
      if (!before)
        return '2 of 3 correct. Friday is too late for the first customer.';
      if (!by)
        return '2 of 3 correct. The score stayed the same, but now the second customer loses a valid offer.';
      return '3 of 3 correct. This rule understands both deadlines. Try it on fresh cases next.';
    },
    playbooks() {
      const specific = input.value === 'specific';
      const general = input.value === 'general';
      find('[data-monday]').textContent = specific
        ? 'Monday · too late'
        : 'Sunday · on time';
      find('[data-sunday]').textContent = general
        ? 'Saturday · on time'
        : 'Sunday · too late';
      if (specific)
        return 'The tip mentions Friday alone. It misses the reason that promise failed.';
      return general
        ? 'Both promises work. The lesson applies even when the deadline changes.'
        : 'Sunday works for one customer. The second customer needs an earlier delivery.';
    },
    observability() {
      const duration = { order: 0.2, stock: 4, reply: 0.8 }[input.value];
      const saved = duration / 2;
      const remaining = 5 - saved;
      find('[data-duration]').textContent = `${remaining} seconds`;
      find('[data-new-time]').style.width = `${Math.round(remaining * 20)}%`;
      return (
        'Saved ' +
        saved +
        ' seconds. ' +
        (input.value === 'stock'
          ? 'That cuts the total wait by 40%.'
          : 'The stock check still takes four seconds.')
      );
    },
    models() {
      const voice = input.valueAsNumber;
      const cents = 100 + 4 * voice;
      const money = (n) => `$${(n / 100).toFixed(2)}`;
      reading.value = String(voice);
      find('[data-cost]').textContent = money(cents);
      find('[data-extra]').style.width = `${(voice * 4) / 5}%`;
      if (cents === 200) return 'Both routes cost $2.00 per 100 tickets.';
      const winner = cents < 200 ? 'Transcribing first' : 'One model';
      return `${winner} saves ${money(Math.abs(200 - cents))} per 100 tickets.`;
    },
    generation() {
      const id = input.value;
      const issue = input.selectedOptions[0].dataset.issue;
      const valid = ['damage', 'delay', 'other'].includes(issue);
      find('[data-field]').textContent = id
        ? 'Number accepted'
        : 'Optional field absent';
      find('[data-class]').textContent = valid
        ? `${issue} accepted`
        : `${issue} rejected`;
      find('[data-match]').textContent = !valid
        ? 'Check skipped'
        : !id
          ? 'No ID to check'
          : id === '481'
            ? 'Matches #481'
            : `${id} ≠ 481`;
      if (!valid)
        return 'Validation failed. Ax can retry with the allowed labels before your app sees a result.';
      if (!id)
        return 'The signature allows a missing ID. Ask for the number before looking up an order.';
      return id === '481'
        ? 'The fields match the message. Verify ownership before revealing order details.'
        : 'The type checks pass, but 2 is the quantity. Stop before the order lookup.';
    },
    decisions() {
      const cutoff = input.valueAsNumber;
      reading.value = (cutoff / 100).toFixed(2);
      lab.style.setProperty('--cutoff', `${cutoff}%`);
      let flagged = 0;
      let errors = 0;
      const rows = all('[data-prob]');
      for (const row of rows) {
        const flag = Number(row.dataset.prob) >= cutoff;
        const mistake = flag && row.dataset.damaged === 'false';
        row.querySelector('strong').textContent = mistake
          ? 'False flag'
          : flag
            ? 'Flag'
            : 'Review';
        row.classList.toggle('lab-error', mistake);
        if (flag) flagged++;
        if (mistake) errors++;
      }
      return `${flagged} flagged · ${errors} false alarm${errors === 1 ? '' : 's'} · ${rows.length - flagged} for review`;
    },
    agents() {
      const trace = (first, second, third) => {
        find('[data-order-call]').textContent = first[0];
        find('[data-order]').textContent = first[1];
        find('[data-stock-call]').textContent = second[0];
        find('[data-available]').textContent = second[1];
        find('[data-next]').textContent = third[0];
        find('[data-quotes]').textContent = third[1];
      };
      if (input.value === 'receipt') {
        trace(
          ['Customer confirms', 'East · Thursday'],
          ['Place order', 'No response'],
          ['Look up receipt', 'Order confirmed']
        );
        return 'The order went through. Show the existing confirmation. Sending the order again could charge the customer twice.';
      }
      trace(
        ['Check West', 'Sold out'],
        ['Check East', 'No response'],
        ['Retry East', '3 pairs']
      );
      return 'Keep the West result. Checking East again is safe because a stock lookup can’t place an order.';
    },
    workflows() {
      const policy = input.valueAsNumber;
      const order = 300;
      const decision = 100;
      const scale = (ms) =>
        `${(100 * ms) / (order + Number(input.max) + decision)}%`;
      const wait = Math.max(order, policy);
      reading.value = `${policy} ms`;
      find('[data-sequential]').textContent = `${order + policy + decision} ms`;
      find('[data-parallel]').textContent = `${wait + decision} ms`;
      for (const bar of all('[data-policy-bar]'))
        bar.style.width = scale(policy);
      find('[data-join]').style.left = scale(wait);
      const slower =
        order === policy
          ? 'Both lookups finish together.'
          : `${order > policy ? 'Order' : 'Policy'} is the slower lookup.`;
      return `${Math.min(order, policy)} ms saved. ${slower}`;
    },
    optimization() {
      const penalty = input.valueAsNumber;
      reading.value = `${penalty} point${penalty === 1 ? '' : 's'}`;
      const [original, candidate] = all('[data-prompt]').map((row) => {
        const score =
          row.querySelectorAll('[data-outcome=decline]').length +
          penalty * row.querySelectorAll('[data-outcome=late]').length;
        row.querySelector('strong').textContent =
          `${score} pt${score === 1 ? '' : 's'}`;
        return score;
      });
      if (original === candidate)
        return 'Equal cost. Two avoided declines offset one new late promise.';
      return original < candidate
        ? 'The original wins on cost, even though the candidate gets 5 of 6 correct.'
        : 'The candidate wins on cost. Check whether one new late promise is acceptable.';
    },
    training() {
      const grouped = input.value === 'order';
      let overlaps = 0;
      for (const row of all('[data-order]')) {
        const [first, followup] = row.querySelectorAll('span');
        const heldOut = row.dataset.order === '513';
        first.textContent = grouped && heldOut ? 'Test' : 'Train';
        followup.textContent = (grouped ? heldOut : row.dataset.order !== '481')
          ? 'Test'
          : 'Train';
        for (const cell of [first, followup])
          cell.classList.toggle('lab-test', cell.textContent === 'Test');
        if (first.textContent !== followup.textContent) overlaps++;
      }
      return overlaps
        ? `${overlaps} orders appear in both sets. Neither test message comes from an unseen order.`
        : 'No overlap. Both test messages belong to order #513, which the model never saw during training.';
    },
    mcp() {
      const placingOrder = input.value === 'place-order';
      find('[data-tool]').textContent = placingOrder
        ? 'place_order'
        : input.value === 'delivery'
          ? 'get_delivery_date'
          : 'check_stock';
      find('[data-policy]').textContent = placingOrder
        ? 'Customer has not confirmed'
        : 'Read-only access allowed';
      find('[data-dispatch]').textContent = placingOrder ? 'Blocked' : 'Called';
      return placingOrder
        ? 'No order was placed. Ask for confirmation before allowing a purchase.'
        : 'The store allows the lookup. The agent can use the result without changing an order.';
    },
    events() {
      const anonymous = input.value === 'anonymous';
      const duplicate = input.value === 'duplicate';
      find('[data-identity]').textContent = anonymous
        ? 'Unknown sender'
        : 'Authenticated';
      find('[data-delivery]').textContent = duplicate
        ? 'Already accepted'
        : 'New event';
      find('[data-route]').textContent = anonymous
        ? 'No matching authorized route'
        : duplicate
          ? 'Already delivered'
          : 'Wake inventory agent';
      return anonymous
        ? 'The authenticated route does not match. No model call.'
        : duplicate
          ? 'The store recognizes this event identity. The existing delivery is not repeated.'
          : 'The event matches the configured wake route. Start one inventory investigation.';
    },
    axir() {
      const retry = input.value === 'retry';
      const accept = input.value === 'accept';
      find('[data-action]').textContent = retry
        ? 'Request correction'
        : accept
          ? 'Skip validation'
          : 'Substitute locally';
      find('[data-label]').textContent = accept ? 'neutral' : 'positive';
      if (retry) return 'Pass. The label is positive after exactly 2 requests.';
      return accept
        ? 'Fail. The label is outside the allowed set and only 1 request ran.'
        : 'Fail. The label matches, but the runtime made 1 request instead of 2.';
    },
  };
  function update() {
    result.value = lessons[lab.dataset.lab]();
    if (reading) input.setAttribute('aria-valuetext', reading.value);
  }
  input.addEventListener('input', update);
  update();
})();

for (const chart of document.querySelectorAll('[data-plan-chart]')) {
  const buttons = chart.querySelectorAll('[data-plan-filter]');
  const views = chart.querySelectorAll('[data-plan-view]');
  for (const button of buttons) {
    button.addEventListener('click', () => {
      for (const item of buttons)
        item.setAttribute('aria-pressed', String(item === button));
      for (const view of views)
        view.hidden = view.dataset.planView !== button.dataset.planFilter;
    });
  }
}

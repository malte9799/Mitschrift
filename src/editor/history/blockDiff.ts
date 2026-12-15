interface JsonNode {
  type?: string;
  text?: string;
  content?: JsonNode[];
}

export interface DiffRow {
  kind: 'same' | 'add' | 'del';
  text: string;
}

interface Item {
  /** Gleichheit: der ganze Block inklusive Formatierung und Attribute. */
  key: string;
  /** Anzeige: lesbarer Text, bei Blöcken ohne Text der Typ in eckigen Klammern. */
  text: string;
}

function plain(n: JsonNode): string {
  if (n.text) return n.text;
  return (n.content ?? []).map(plain).join(n.content?.[0]?.type === 'text' || n.type === 'paragraph' ? '' : ' ');
}

function items(content: string): Item[] {
  if (!content) return [];
  let doc: JsonNode;
  try {
    doc = JSON.parse(content) as JsonNode;
  } catch {
    return [{ key: content, text: content }];
  }
  return (doc.content ?? []).map((n) => {
    const text = plain(n).replace(/\s+/g, ' ').trim();
    return { key: JSON.stringify(n), text: text || `[${n.type ?? 'Block'}]` };
  });
}

/** Blockweiser Vergleich (längste gemeinsame Teilfolge): was kam seit `before` hinzu, was fiel weg. */
export function diffBlocks(before: string, after: string): DiffRow[] {
  const a = items(before);
  const b = items(after);
  // Gleichen Anfang und gleiches Ende vorab abziehen – bei Notizen mit wenigen Änderungen bleibt kaum etwas übrig.
  let start = 0;
  while (start < a.length && start < b.length && a[start].key === b[start].key) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1].key === b[endB - 1].key) {
    endA--;
    endB--;
  }
  const head = a.slice(0, start).map<DiffRow>((i) => ({ kind: 'same', text: i.text }));
  const tail = a.slice(endA).map<DiffRow>((i) => ({ kind: 'same', text: i.text }));
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);

  const rows: DiffRow[] = [];
  if (x.length * y.length > 2_000_000) {
    // Zu groß für die Tabelle: alles Alte weg, alles Neue dazu.
    for (const i of x) rows.push({ kind: 'del', text: i.text });
    for (const i of y) rows.push({ kind: 'add', text: i.text });
  } else {
    const lcs = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        lcs[i][j] = x[i].key === y[j].key ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i].key === y[j].key) {
        rows.push({ kind: 'same', text: x[i].text });
        i++;
        j++;
      } else if (i < x.length && (j === y.length || lcs[i + 1][j] >= lcs[i][j + 1])) {
        // Bei Gleichstand zuerst das Entfernte, dann das Neue – so liest sich eine Änderung als „alt → neu“.
        rows.push({ kind: 'del', text: x[i++].text });
      } else {
        rows.push({ kind: 'add', text: y[j++].text });
      }
    }
  }
  return [...head, ...rows, ...tail];
}

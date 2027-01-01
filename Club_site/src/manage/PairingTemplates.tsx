import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { USUAL_WEIGHTS, type PairingTemplate, type PairingType } from '../core/pairing';
import { RecordForm, type Field } from './RecordForm';

export interface Templates {
  pairing: PairingTemplate[];
  polls: { id: number; name: string; options: string[] }[];
}

export const TYPES: Record<PairingType, string> = { 'weighted-round-robin': 'Everyone meets everyone', 'weighted-swiss': 'Swiss' };

export function PairingTemplates() {
  const { data, error, retry } = useAnswer<Templates>(askAsEditor, '/edit/templates');
  return (
    <Page title="Pairing rules" intro="How good each possible pair is. To pair a round, open its competition and choose “Pair the next round”.">
      <section>
        <h2>The club’s usual rules</h2>
        <p><strong>{TYPES['weighted-round-robin']}</strong>, as in division 1: those who have not met come first. <strong>{TYPES['weighted-swiss']}</strong>, as in division 2: those close in the table come first, for when people come irregularly. These are always there.</p>
      </section>
      <section>
        <h2>Your own</h2>
        {!data && <Waiting error={error} retry={retry} />}
        {data && <ul>{data.pairing.map(({ id, name, type }) => <li key={id}><Link to={`/manage/pairing/${String(id)}/`}>{name}</Link> <span className="muted">({TYPES[type]})</span></li>)}</ul>}
        <div className="actions">{Object.entries(TYPES).map(([type, label]) => <Link key={type} className="button" to={`/manage/pairing/new/?type=${type}`}>New: {label}</Link>)}</div>
      </section>
    </Page>
  );
}

const between = (count: number, isLast: boolean) => (count === 0 ? 'next to each other in the table' : `${String(count)}${isLast ? ' or more' : ''} between them`);

/** One number field for every weight, named by its place in the lists. */
function weightFields(type: PairingType): Field[] {
  const { never, once } = USUAL_WEIGHTS[type];
  const seasons = ['nor last season', 'but once last season', 'but more often last season'];
  return [
    ...never.map((_, i): Field => ({
      name: `never${String(i)}`, type: 'number', required: true,
      label: `Not met this season, ${type === 'weighted-swiss' ? between(i, i === never.length - 1) : (seasons[i] ?? '')}`,
    })),
    ...once.map((_, i): Field => ({ name: `once${String(i)}`, type: 'number', required: true, label: `Met once, ${between(i, i === once.length - 1)}` })),
    { name: 'often', type: 'number', required: true, label: 'Met twice or more' },
  ];
}

export function EditPairingTemplate() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<Templates>(askAsEditor, '/edit/templates');
  if (!data) return <Page title="Pairing rules"><Waiting error={error} retry={retry} /></Page>;
  const template = data.pairing.find((one) => String(one.id) === id);
  if (id !== 'new' && !template) return <NotFound />;
  const type = template?.type ?? (params.get('type') === 'weighted-swiss' ? 'weighted-swiss' : 'weighted-round-robin');
  const { never, once, often } = template?.weights ?? USUAL_WEIGHTS[type];
  const list = (name: string, weights: number[]) => weights.map((weight, i) => [`${name}${String(i)}`, String(weight)]);
  const path = `/edit/pairingTemplates${template ? `/${id}` : ''}`;
  return (
    <Page title={template?.name ?? 'New pairing rules'} intro={`${TYPES[type]}. The higher the number, the sooner two players are paired. The round with the highest sum is chosen.`}>
      <div className="narrow">
        <RecordForm
          fields={[{ name: 'name', label: 'Name', required: true, most: 120, hint: 'For example: Division 1.' }, ...weightFields(type)]}
          initial={{ name: template?.name ?? '', ...(Object.fromEntries([...list('never', never), ...list('once', once)]) as Record<string, string>), often: String(often) }}
          save={async (values) => {
            const weights = { never: never.map((_, i) => Number(values[`never${String(i)}`])), once: once.map((_, i) => Number(values[`once${String(i)}`])), often: Number(values['often']) };
            await askAsEditor(path, { method: template ? 'PUT' : 'POST', body: { name: values['name'], type, weights } });
            await navigate('/manage/pairing/');
          }}
          {...(template && {
            remove: {
              question: `Delete ${template.name}? No competition changes.`,
              run: async () => {
                await askAsEditor(path, { method: 'DELETE' });
                await navigate('/manage/pairing/');
              },
            },
          })}
        />
      </div>
    </Page>
  );
}

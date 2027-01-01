import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { ask, messageOf, useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { showDay } from '../core/days';
import type { PollView } from '../core/types';
import type { Templates } from './PairingTemplates';
import { RecordForm, type Field, type Values } from './RecordForm';

interface Poll {
  id: number;
  title: string;
  token: string;
  isOpen: 0 | 1;
  createdAt: string;
  votes: number;
}

const ANSWERS: Field = { name: 'options', label: 'Answers', type: 'area', rows: 4, required: true, hint: 'One on each line, two to twenty.' };
const answersIn = ({ options = '' }: Values) => String(options).split('\n').map((line) => line.trim()).filter(Boolean);

export function Polls() {
  const polls = useAnswer<Poll[]>(askAsEditor, '/edit/polls');
  const templates = useAnswer<Templates>(askAsEditor, '/edit/templates');
  return (
    <Page title="Polls" intro="Anyone with the link can vote, without an account." actions={<Link className="button primary" to="/manage/polls/new/">New poll</Link>}>
      {!polls.data && <Waiting error={polls.error} retry={polls.retry} />}
      {polls.data?.length === 0 && <p className="empty">No polls yet.</p>}
      {polls.data && polls.data.length > 0 && (
        <div className="table">
          <table>
            <thead><tr><th>Poll</th><th>Made on</th><th className="number">Votes</th><th /></tr></thead>
            <tbody>
              {polls.data.map((poll) => (
                <tr key={poll.id}>
                  <td><Link to={`/manage/polls/${String(poll.id)}/`}>{poll.title}</Link></td>
                  <td className="muted">{showDay(poll.createdAt.slice(0, 10))}</td>
                  <td className="number">{poll.votes}</td>
                  <td><span className={poll.isOpen ? 'badge good' : 'badge'}>{poll.isOpen ? 'Open' : 'Closed'}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section>
        <h2>Answers to start from</h2>
        <p className="muted">Sets of answers you use often.</p>
        <ul>{templates.data?.polls.map(({ id, name, options }) => <li key={id}><Link to={`/manage/poll-templates/${String(id)}/`}>{name}</Link>: {options.join(', ')}</li>)}</ul>
        <p><Link to="/manage/poll-templates/new/">Add a set</Link></p>
      </section>
    </Page>
  );
}

export function NewPoll() {
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<Templates>(askAsEditor, '/edit/templates');
  const [template, setTemplate] = useState<number | null>(null);
  if (!data) return <Page title="New poll"><Waiting error={error} retry={retry} /></Page>;
  const options = data.polls.find(({ id }) => id === template)?.options ?? ['Yes', 'No', 'Maybe'];
  return (
    <Page title="New poll" intro="The answers cannot be changed later, because people will have voted for them.">
      <div className="narrow stack">
        {data.polls.length > 0 && (
          <div className="filters">
            <label>Start from <select value={template ?? ''} onChange={(event) => { setTemplate(Number(event.target.value) || null); }}>
              <option value="">Yes, No, Maybe</option>
              {data.polls.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select></label>
          </div>
        )}
        <RecordForm
          key={template} saveLabel="Make the poll"
          fields={[{ name: 'title', label: 'Question', required: true, most: 200, hint: 'For example: Who can play on Thursday 7 January?' }, ANSWERS]}
          initial={{ title: '', options: options.join('\n') }}
          save={async (values) => {
            const { id } = await askAsEditor<{ id: number }>('/edit/polls', { method: 'POST', body: { title: values['title'], options: answersIn(values) } });
            await navigate(`/manage/polls/${String(id)}/`);
          }}
        />
      </div>
    </Page>
  );
}

export function PollDetails() {
  const id = Number(useParams().id);
  const { data, error, retry } = useAnswer<Poll[]>(askAsEditor, '/edit/polls');
  if (!data) return <Page title="Poll"><Waiting error={error} retry={retry} /></Page>;
  const poll = data.find((one) => one.id === id);
  return poll ? <OnePoll poll={poll} reload={retry} /> : <NotFound />;
}

function OnePoll({ poll, reload }: { poll: Poll; reload: () => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [isCopied, setIsCopied] = useState(false);
  const votes = useAnswer<PollView>(ask, `/vote/${poll.token}`);
  const path = `/edit/polls/${String(poll.id)}`;
  const link = `${location.origin}/vote/#${poll.token}`;
  const run = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      reload();
      votes.retry();
    } catch (problem) {
      setError(messageOf(problem));
    }
  };
  return (
    <Page title={poll.title} intro={<span className={poll.isOpen ? 'badge good' : 'badge'}>{poll.isOpen ? 'Open' : 'Closed'}</span>}>
      <section className="card">
        <h2>The link for voters</h2>
        <div className="actions">
          <input readOnly aria-label="Link" value={link} onFocus={(event) => { event.target.select(); }} />
          <button type="button" className="button primary" onClick={() => { void run(async () => { await navigator.clipboard.writeText(link); setIsCopied(true); }); }}>{isCopied ? 'Copied' : 'Copy'}</button>
          <button type="button" className="button" onClick={() => { void run(() => askAsEditor(path, { method: 'PUT', body: { isOpen: !poll.isOpen } })); }}>{poll.isOpen ? 'Close the poll' : 'Open it again'}</button>
        </div>
      </section>
      {error && <p className="notice error" role="alert">{error}</p>}
      <section>
        <h2>Votes</h2>
        {!votes.data && <Waiting error={votes.error} retry={votes.retry} />}
        {votes.data?.votes.length === 0 && <p className="empty">No votes yet.</p>}
        {votes.data?.options.map((option, i) => {
          const names = votes.data?.votes.filter(({ choice }) => choice === i) ?? [];
          return names.length > 0 && (
            <div key={option}>
              <h3>{option} <span className="badge">{names.length}</span></h3>
              <ul className="names">
                {names.map((vote) => (
                  <li key={vote.id}>{vote.name} <button type="button" className="link small" aria-label={`Remove the vote of ${vote.name}`} onClick={() => { if (confirm(`Remove the vote of ${vote.name}?`)) void run(() => askAsEditor(`${path}/${String(vote.id)}`, { method: 'DELETE' })); }}>Remove</button></li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
      <section className="narrow">
        <h2>Change the question</h2>
        <RecordForm
          key={poll.title} fields={[{ name: 'title', label: 'Question', required: true, most: 200 }]} initial={{ title: poll.title }}
          save={async ({ title }) => {
            await askAsEditor(path, { method: 'PUT', body: { title } });
            reload();
          }}
          remove={{
            question: `Delete this poll and its ${String(poll.votes)} votes? This cannot be undone.`,
            run: async () => {
              await askAsEditor(path, { method: 'DELETE' });
              await navigate('/manage/polls/');
            },
          }}
        />
      </section>
    </Page>
  );
}

export function EditPollTemplate() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<Templates>(askAsEditor, '/edit/templates');
  if (!data) return <Page title="Answers"><Waiting error={error} retry={retry} /></Page>;
  const template = data.polls.find((one) => String(one.id) === id);
  if (id !== 'new' && !template) return <NotFound />;
  const path = `/edit/pollTemplates${template ? `/${id}` : ''}`;
  return (
    <Page title={template?.name ?? 'New set of answers'} intro="Polls that were made from it stay as they are.">
      <div className="narrow">
        <RecordForm
          fields={[{ name: 'name', label: 'Name', required: true, most: 120 }, ANSWERS]}
          initial={{ name: template?.name ?? '', options: template?.options.join('\n') ?? '' }}
          save={async (values) => {
            await askAsEditor(path, { method: template ? 'PUT' : 'POST', body: { name: values['name'], options: answersIn(values) } });
            await navigate('/manage/polls/');
          }}
          {...(template && {
            remove: {
              question: `Delete ${template.name}?`,
              run: async () => {
                await askAsEditor(path, { method: 'DELETE' });
                await navigate('/manage/polls/');
              },
            },
          })}
        />
      </div>
    </Page>
  );
}

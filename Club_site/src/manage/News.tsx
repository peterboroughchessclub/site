import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { newsSource, useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { showDay, today } from '../core/days';
import type { NewsPost } from '../core/types';
import { newsHtml } from '../news/markdown';
import { RecordForm, valuesOf, type Field, type Value } from './RecordForm';

export function NewsToEdit() {
  const { data, error, retry } = useAnswer<NewsPost[]>(askAsEditor, '/edit/news');
  return (
    <Page title="News posts" intro="Everything, with what is not public yet." actions={<Link className="button primary" to="/manage/news/new/">Write a post</Link>}>
      {!data && <Waiting error={error} retry={retry} />}
      {data?.length === 0 && <p className="empty">No posts yet.</p>}
      {data && data.length > 0 && (
        <div className="table">
          <table>
            <thead><tr><th>Date</th><th>Title</th><th /></tr></thead>
            <tbody>
              {data.map(({ id, title, publishedOn, isPublished, importantUntil }) => (
                <tr key={id}><td className="muted">{showDay(publishedOn)}</td><td><Link to={`/manage/news/${String(id)}/`}>{title}</Link></td><td>{isPublished === 0 && <span className="badge warn">Draft</span>}{isPublished === 1 && importantUntil && importantUntil >= today() && <span className="badge good">On the front page until {showDay(importantUntil)}</span>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

const FIELDS: Field[] = [
  { name: 'title', label: 'Title', required: true, most: 200 },
  { name: 'publishedOn', label: 'Date', type: 'date', required: true },
  { name: 'summary', label: 'Summary', type: 'area', rows: 2, hint: 'One or two sentences for the list of news.' },
  { name: 'importantUntil', label: 'Important until', type: 'date', hint: 'Shows the title and summary large on the front page, up to and including this day. Leave it empty for ordinary news.' },
  { name: 'body', label: 'Text', type: 'area', rows: 14, hint: 'An empty line starts a new paragraph. ## makes a heading, **two stars** make bold, - makes a list, and [words](address) makes a link. A board from lichess can be pasted as its embed code.' },
  { name: 'slug', label: 'Address', hint: 'What comes after /news/. Left empty, it is made from the title. If you change it later, old links stop working.' },
  { name: 'isPublished', label: 'Show it to everyone', type: 'check', hint: 'Without the tick it stays a draft.' },
];

export function EditNews() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<NewsPost[]>(askAsEditor, '/edit/news');
  if (!data) return <Page title="News post"><Waiting error={error} retry={retry} /></Page>;
  const post = data.find((one) => String(one.id) === id);
  if (id !== 'new' && !post) return <NotFound />;
  const path = `/edit/news${post ? `/${String(post.id)}` : ''}`;
  return (
    <Page title={post?.title ?? 'New post'}>
      <RecordForm
        key={id} fields={FIELDS} initial={valuesOf(FIELDS, post ?? { publishedOn: today() })}
        preview={({ body = '' }) => <Preview body={body} />}
        save={async (values) => {
          const slug = String(values['slug']).trim() || slugOf(String(values['title']));
          await askAsEditor(path, { method: post ? 'PUT' : 'POST', body: { ...values, slug } });
          await newsSource.refresh(true);
          await navigate(values['isPublished'] ? `/news/${slug}/` : '/manage/news/');
        }}
        {...(post && {
          remove: {
            question: `Delete “${post.title}”? This cannot be undone. To hide it, take away the tick instead.`,
            run: async () => {
              await askAsEditor(path, { method: 'DELETE' });
              await newsSource.refresh(true);
              await navigate('/manage/news/');
            },
          },
        })}
      />
    </Page>
  );
}

function Preview({ body }: { body: Value }) {
  if (!body) return null;
  return (
    <details open>
      <summary>How the text will look</summary>
      <div className="prose preview" dangerouslySetInnerHTML={{ __html: newsHtml(String(body)) }} />
    </details>
  );
}

/** "Café & Queen's Cup!" becomes "cafe-queens-cup". */
export function slugOf(title: string): string {
  const plain = title.normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase();
  return plain.replace(/[^a-z\d]+/g, '-').replace(/^-|-$/g, '') || 'post';
}

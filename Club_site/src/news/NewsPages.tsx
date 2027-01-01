import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { ask, newsSource, useSource } from '../app/service';
import { showDay } from '../core/days';
import type { NewsItem, NewsPost } from '../core/types';
import { newsHtml } from './markdown';

export function NewsList({ posts }: { posts: NewsItem[] }) {
  return (
    <ul className="news">
      {posts.map(({ id, title, slug, publishedOn, summary }) => (
        <li key={id}>
          <time className="muted small" dateTime={publishedOn}>{showDay(publishedOn, 'long')}</time>
          <h3><Link to={`/news/${slug}/`}>{title}</Link></h3>
          {summary && <p className="muted">{summary}</p>}
        </li>
      ))}
    </ul>
  );
}

export function NewsPage() {
  const { data, error, retry } = useSource(newsSource);
  return (
    <Page title="Club news" intro="Event write-ups, results round-ups and club notices.">
      {!data && <Waiting error={error} retry={retry} />}
      {data && (data.length > 0 ? <NewsList posts={data} /> : <p className="empty">No news posted yet.</p>)}
    </Page>
  );
}

export function PostPage() {
  const { slug = '' } = useParams();
  // A new post starts afresh instead of showing the one before.
  return <Post key={slug} slug={slug} />;
}

function Post({ slug }: { slug: string }) {
  const [post, setPost] = useState<NewsPost | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isHere = true;
    ask<NewsPost>(`/news/${encodeURIComponent(slug)}`).then(
      (found) => { if (isHere) setPost(found); },
      (problem: unknown) => { if (isHere) setError(problem instanceof Error ? problem.message : String(problem)); },
    );
    return () => { isHere = false; };
  }, [slug, tries]);
  if (!post) return <Page title="News"><Waiting error={error} retry={() => { setError(null); setTries(tries + 1); }} /></Page>;
  return (
    <Page title={post.title} intro={<time dateTime={post.publishedOn}>{showDay(post.publishedOn, 'long')}</time>}>
      <article className="prose wide" dangerouslySetInnerHTML={{ __html: newsHtml(post.body) }} />
      <p><Link to="/news/">All news</Link></p>
    </Page>
  );
}

import { marked } from 'marked';
import { Link } from 'react-router';
import privacy from '../../../docs/score-sheet-privacy.md?raw';
import { Page } from '../app/Page';
import { newsSource, useSource } from '../app/service';
import { useLeague } from '../league/data';
import { Leaderboards, NextGames } from '../league/OverviewPage';
import { isImportant, NewsList, Notices } from '../news/NewsPages';
import gallery from './gallery.html?raw';
import history from './history.html?raw';
import homeBottom from './home-bottom.html?raw';
import homeTop from './home-top.html?raw';
import trophies from './trophies.html?raw';
import tuition from './tuition.html?raw';

/** The text of these pages is in the .html files next to this one, so that changing it needs no React. */
function Text({ html, wide = false }: { html: string; wide?: boolean }) {
  return <div className={wide ? 'prose wide' : 'prose'} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function Home() {
  const { data: news } = useSource(newsSource);
  // What stands above is not repeated below.
  const latest = news?.filter((post) => !isImportant(post)).slice(0, 3) ?? [];
  const { data: league } = useLeague();
  return (
    <>
      <title>Peterborough Chess Club</title>
      <div className="hero">
        <div>
          {news && <Notices posts={news} />}
          <h1>Chess in Peterborough since 1893</h1>
          <p>A friendly club for every level. Play your first game or join our rated league. We meet on Thursday evenings at the Broadway Club.</p>
          <div className="actions">
            <Link className="button accent" to="/overview/">League tables</Link>
            <a className="button outline" href="#meet">When we meet</a>
          </div>
        </div>
      </div>
      <div dangerouslySetInnerHTML={{ __html: homeTop }} />
      {league && <NextGames data={league} most={3} />}
      {league && (
        <section>
          <div className="page-head"><h2>Top of the league</h2><Link to="/overview/">Tables and ratings</Link></div>
          <Leaderboards data={league} />
        </section>
      )}
      {latest.length > 0 && (
        <section>
          <div className="page-head"><h2>Latest news</h2><Link to="/news/">All news</Link></div>
          <NewsList posts={latest} />
        </section>
      )}
      <div className="prose split" dangerouslySetInnerHTML={{ __html: homeBottom }} />
    </>
  );
}

export function History() {
  return (
    <Page title="History" intro="The club was founded at The Bedford Coffee House on 30 August 1893. We have played in Peterborough ever since.">
      <Text html={history} />
    </Page>
  );
}

export function Trophies() {
  return (
    <Page title="Trophies" intro={<>These are the cups we play for. <Link to="/competitions/">Competitions</Link> has the current standings.</>}>
      <Text html={trophies} />
    </Page>
  );
}

export function Tuition() {
  return (
    <Page
      title="Tuition"
      intro="Free help for beginners and for players who want to improve."
    >
      <Text html={tuition} />
    </Page>
  );
}

export function Gallery() {
  return <Page title="Gallery" intro="Photographs from club nights and competitions."><Text wide html={gallery} /></Page>;
}

/** The score sheet reader links to this page. Its text stays with the earlier website until that is replaced. */
export function Privacy() {
  const text = privacy.replace(/^# .*\r?\n/, '');
  return <Page title="Score sheet reader: privacy"><Text html={marked.parse(text, { async: false })} /></Page>;
}

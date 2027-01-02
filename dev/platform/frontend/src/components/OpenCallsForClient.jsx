// A band on a client's own screen: open calls waiting, and how long is left.
//
// The second door Open Calls never had. Before this the section was reachable
// from exactly one place, the rail link, so the module that needs looking at
// daily was the one you had to remember to visit. Earned is where somebody
// sits when they are thinking about a client's profile, which is where an
// award deadline is worth knowing about.
//
// Daniel asked whether Open Calls should merge into Biz dev under a renamed
// heading. It should not, and the reasoning is in docs/corbel/agent-guide.md:
// they run on the same machinery but serve opposite beneficiaries, Biz dev is
// the section a licensee switches off while Open Calls is the one Caro most
// needs, and no honest name covers both. The problem was never the section's
// home. It was that the section had one door.
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../utils/api';
import { deadlineIsTight, deadlineWord } from '../utils/openCalls';

export default function OpenCallsForClient({ clientId }) {
  const [mine, setMine] = useState(null);

  // Reads the directory-wide summary and picks this client out of it, rather
  // than having a per-client endpoint of its own. One query, one set of rules
  // about what "waiting" means, and no way for this band and the client card
  // to disagree about the same number.
  useEffect(() => {
    if (!clientId) return undefined;
    let live = true;
    api.get('/opportunities/summary/by-client')
      .then((r) => { if (live) setMine((r?.clients || {})[clientId] || null); })
      // Silent. This is a secondary read-out on somebody else's screen, and an
      // error banner here would be about Open Calls on a page about coverage.
      .catch(() => { if (live) setMine(null); });
    return () => { live = false; };
  }, [clientId]);

  // Nothing waiting, nothing to say. A permanent "0 open calls" is a line a
  // reader learns to skip, and then does not see on the day it says 4. This is
  // the same mistake that made the rail link easy to stop noticing.
  if (!mine || !mine.waiting) return null;

  const tight = deadlineIsTight(mine.next_deadline);
  return (
    <Link to={`/open-calls?client=${clientId}`} className={`opencalls-readout${tight ? ' is-tight' : ''}`}>
      <span className="opencalls-readout-count">
        {mine.waiting} open {mine.waiting === 1 ? 'call' : 'calls'} waiting on a decision
      </span>
      {mine.next_deadline && (
        <span className="opencalls-readout-when">Nearest closes {deadlineWord(mine.next_deadline)}</span>
      )}
      <span className="opencalls-readout-go" aria-hidden="true">→</span>
    </Link>
  );
}

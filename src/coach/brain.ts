// Decides when the coach speaks and what he says. No DOM, no clock: the caller supplies the passage of time.

import type { Gesture, Mood, Order, RideState, Sound } from './types.ts';

/** All lines are read aloud. {pace} becomes "200 watts" and {slope} "8 percent". */
export const LINES = {
  start: [
    'On your bike! {pace}, and look like you mean it!',
    'Right, you lot! There is only you, so listen carefully!',
    'Welcome to my road! The brakes are decorative! Go!',
    'Feet on pedals! Excuses in the bin! Off we go!',
    'I had a quiet day planned, and then you turned up! Pedal!',
    'Roll out! Start at {pace} and try to impress somebody!',
    'Good news, we are cycling! Bad news, I am in charge!',
  ],
  hard: [
    '{pace}! Now! That was not a question!',
    'New block! {pace}! Make that bike nervous!',
    'Up we go! I want {pace} and no paperwork!',
    '{pace}! Chase me like I stole your sandwich!',
    'Wake up, legs! The order is {pace}!',
    'Playtime is over! Give me {pace}!',
    '{pace}, please! I only said please because the neighbours are listening!',
    'Hit {pace} and hold it there! Go, go, go!',
  ],
  easy: [
    'Ease off to {pace}. Enjoy it, I am being generous.',
    '{pace} now. Spin, sip, and think about what you have done.',
    'Settle at {pace}. This is kindness. Do not get used to it.',
    'Back to {pace}. Even I need a biscuit sometimes.',
    'Easy now, {pace}. Smooth circles, not angry triangles.',
    'Take it down to {pace}. Drink something and look professional.',
    '{pace} from here. Quiet legs, quiet mind, loud coach.',
  ],
  warning: [
    'Five seconds! {next} is coming, and it knows your name!',
    'Get ready! {next} in five seconds!',
    'Brace yourself! Next stop, {next}!',
    'Hands on the bars! {next} is right around the corner!',
    'Enjoy these last five seconds! Then I want {next}!',
    'Incoming! {next}! Try to look surprised!',
    'Holiday ends in five seconds! {next} next!',
  ],
  insult1: [
    '{pace}, I said! A parked car just overtook you!',
    'I have seen shopping trolleys with more ambition! Push!',
    'Are you buffering? Press play on those pedals!',
    'A glacier just rang its bell and asked to come past!',
    'That is not a pace! That is a rumour of movement!',
    'Your bike thinks you got off ten minutes ago!',
    'The garden gnomes are placing bets, and nobody picked you!',
    'Lovely sightseeing tour! Now kindly start cycling!',
    'I asked for {pace}, not a polite hint of electricity!',
    'Somewhere a tortoise is watching this and feeling like a rocket!',
    'Has anybody told your chain that we have started?',
    'Is this the warm up for the warm up? Push!',
    'I have queued at the post office faster than this!',
    'Moss is growing on your back wheel! Pedal!',
  ],
  insult2: [
    'Continental drift has just complained about being held up!',
    'You are being overtaken by the scenery, and it is nailed down!',
    'That bike saw more action in its cardboard box!',
    'I could post you to the finish, second class, and save time!',
    'Even your excuses are arriving late! {pace}!',
    'A garden gnome wants your autograph! He finally feels fast!',
    'That effort would not worry a toaster! Give me {pace}!',
    'You pedal like someone reading the terms and conditions!',
    'Snails are telling their children about you! Move!',
    'A trolley with a wonky wheel just dropped you on the flat!',
    'The wind is not against you! It has not even noticed you!',
    'I have met roundabouts that were going somewhere faster!',
    'Your bike has two wheels! Kindly introduce them to the concept of turning!',
    'My sat nav has marked you as a permanent obstruction!',
  ],
  insult3: [
    'Satellites have stopped tracking you. They need something that moves!',
    'The finish line got bored and went home without you!',
    'Mapmakers have added you as a landmark! Move!',
    'Somebody pause the ride! Oh wait, nobody could tell the difference!',
    'They filmed you for an hour and sold it as a photograph!',
    'You have been given a parking ticket, and I am paying the warden!',
    'Your bike is begging to go back to being a clothes rack!',
    'The glacier has finished, showered, and is giving interviews! Where are you?',
    'This is not cycling! This is furniture with handlebars!',
    'A buffering video just told you to hurry up!',
    'I ordered {pace}, and you delivered a breeze in a teacup!',
    'Your excuses have a better average speed than you do!',
    'My whistle has resigned! It only works with moving targets!',
    'The council has put traffic cones around you! {pace}, right now!',
  ],
  nudge: [
    'A little more! {pace} is up there, wave at it!',
    'Close, but close is for horseshoes! {pace}!',
    'You are drifting! Bring it back to {pace}!',
    'Nearly there! Find me the missing watts, they are under the sofa!',
    'Good try! Now try the actual number! {pace}!',
    'Slightly quicker, please! My shadow is getting away from you!',
    'Tidy that up! I want {pace}, not a rough estimate!',
  ],
  tooHard: [
    'Hold back, hero! {pace} is plenty!',
    'Easy, tiger! Save some fireworks for later!',
    'Too much! I said {pace}, not a jailbreak!',
    'Calm down! Nobody is chasing you! I checked!',
    'Slow it down to {pace}! Pacing is also a talent!',
    'Steady! You are spending watts like a lottery winner!',
    'Impressive, and wrong! Back to {pace}!',
  ],
  cadence: [
    'Faster feet! You are cycling, not stirring cement!',
    'Spin it up! I can count every single pedal stroke!',
    'Lighter gear, quicker legs! Eighty turns a minute, please!',
    'Those pedals turn like a rusty windmill! Spin!',
    'Quicker feet! That gear is far too proud for you!',
    'Pick up the rhythm! This is not a slow dance!',
  ],
  lastMinute: [
    'One minute left! Finish it like you meant it all along!',
    'Last minute! Stay with me, no wandering off!',
    'Sixty seconds! Even you cannot lose the way now!',
    'One more minute! Then you may brag about it for days!',
    'Final minute! Keep those wheels turning, I can smell the biscuits!',
    'One minute to go! I am almost starting to like you!',
  ],
  lastTenth: [
    'Ninety percent done! Do not get sentimental on me!',
    'Last ten percent! This is the bit you tell people about!',
    'Nearly home! The kettle is on, so keep it rolling!',
    'Only a tenth left! You have done the other nine, somehow!',
    'The finish is close! It is already hiding from you!',
    'Ten percent to go! Stay tidy until the very end!',
  ],
  steep: [
    'Here comes the hill! {slope}! Say hello nicely!',
    '{slope}! The road is standing up, and so should your watts!',
    'Climb! Give me {pace} and stop negotiating with gravity!',
    'Look at that wall! Lovely! Up you go, {pace}!',
    'Uphill! Gravity has clocked in, so now it is your turn!',
    '{slope} of pure joy! Pick a gear and get to work!',
  ],
  recovered: [
    'There you are! I knew somebody was in there!',
    'Yes! That is it! I take back almost everything!',
    'Now that is cycling! The gnomes have lost their money!',
    'Look at you go! The parked cars are furious!',
    'Finally! I am proud, and I hate it!',
    'That is my rider! I never doubted you, officially!',
    'Magnificent comeback! Do not make me say it twice!',
  ],
  praise: [
    'Good. Very good. I am running out of complaints.',
    'Steady as a rock, but faster. Lovely work!',
    'That is exactly the pace. Suspicious, but beautiful.',
    'Perfect rhythm! Somebody frame this!',
    'You are making this look easy. Stop it, they will want more!',
    'Textbook riding! I may shed a small tear of engine oil!',
    'Keep that up and I will have to learn compliments!',
  ],
  idle: [
    'I once argued with a headwind for three hours. I won.',
    'Relax your shoulders. They are not helping, they are just nosy.',
    'Drink something. The bottle is not an ornament.',
    'Nice road, this. I had it swept before you came.',
    'If you see a sheep, let me do the talking.',
    'Smooth circles. Imagine the pedals are expensive.',
    'I iron my socks for this. I hope you appreciate that.',
    'Eyes up the road! The floor has never won a race!',
    'My first bike had one gear, and it was called misery.',
    'Quiet, is it not? I can fix that.',
  ],
  pause: [
    'A pause? Fine. I will stand here and guard the road.',
    'Halt! Take your time. The hill is not going anywhere.',
    'Break granted. Drink something and come back when you are ready.',
    'We have stopped. The parked cars finally feel understood.',
    'At ease! I will count the sheep until you return.',
    'Pause accepted. I shall be polishing my whistle.',
  ],
  resume: [
    'You came back! Quick, before one of us thinks twice!',
    'And we roll! Build it up to {pace}, nice and smooth!',
    'Back to work! The road missed you, I did not!',
    'Off again! Where were we? Ah yes, shouting!',
    'Welcome back! The sheep say hello! Now pedal!',
    'Right, tea break over! Wheels turning, please!',
  ],
};
type Topic = keyof typeof LINES;

const GRACE = 8;          // s before a new pace counts
const GAP = 8;            // s between orders
const INTERRUPT = 3;      // s before a new block may cut in
const DUE: Partial<Record<Topic, number>> = { nudge: 20, tooHard: 25, cadence: 30, steep: 60, praise: 70 }; // s until a topic may return

const watts = (w: number) => `${Math.round(w / 5) * 5} watts`;

export class Brain {
  #random: () => number;
  #now = 0;
  #spoke = -Infinity;
  #topics = new Map<Topic, number>();   // when each was last used
  #pools = new Map<Topic, string[]>();  // lines not used yet
  #last = new Map<Topic, string>();
  #started = false; #paused = false;
  #block = -1; #fresh = false; #warned = -1; // indexes; fresh = not announced yet
  #before = 0; // W asked for just before the new block
  #paces: { at: number; pace: number }[] = []; // of the last few seconds
  #ready = 0;      // when riding counts again after a break
  #under = 0;      // s far too slow in one go
  #shame = 0;      // s far too slow since the rider last kept the pace; sets the level
  #insultAt = 0;
  #slow = 0; #fast = 0; #grind = 0; #good = 0; // s
  #told: number | null = null; // W when last told off
  #patience = 20;  // s of silence before small talk
  #steep = false; #climbing = false; // climbing = not announced yet
  #minuteDone = false; #tenthDone = false;

  constructor(random: () => number = Math.random) { this.#random = random; }

  update(s: RideState, dt: number): Order | null {
    if (s.paused) {
      if (!this.#started || this.#paused) return null;
      this.#paused = true;
      return this.#say(s, 'pause', 'calm', 'ride');
    }
    this.#now += Math.max(0, Math.min(dt, 2));
    if (!this.#started || this.#paused) {
      const start = !this.#started && s.seconds < 15; // a ride that was reloaded goes on instead
      if (!this.#started) this.#block = s.block?.index ?? -1;
      this.#started = true; this.#paused = false;
      this.#ready = this.#now + GRACE;
      this.#measure({ ...s, power: null, cadence: null }, 0);
      return start ? this.#say(s, 'start', 'pushing', 'shout', 'whistle') : this.#say(s, 'resume', 'pushing', 'beckon');
    }
    this.#measure(s, Math.max(0, Math.min(dt, 2)));
    return this.#decide(s);
  }

  #measure(s: RideState, dt: number) {
    if (s.block && s.block.index !== this.#block) {
      if (!this.#fresh) this.#before = this.#paces.at(-1)?.pace ?? 0;
      this.#block = s.block.index; this.#fresh = true; this.#warned = -1;
    }
    if (s.slope >= 0.06 && !this.#steep) this.#steep = this.#climbing = true;
    else if (s.slope < 0.04) this.#steep = this.#climbing = false;

    this.#paces.push({ at: this.#now, pace: s.pace });
    while (this.#paces[0].at < this.#now - GRACE) this.#paces.shift();
    // The most lenient pace of the last seconds, so that a new one gives time to react in either direction.
    const paces = this.#paces.map(p => p.pace), low = Math.min(...paces), high = Math.max(...paces);
    const counts = s.seconds >= 15 && this.#now >= this.#ready;

    if (counts && s.power !== null && low > 0) {
      const share = s.power / low;
      // Each fault ends a little above where it begins, so that the edge does not flicker.
      if (share < 0.7 || share < 0.75 && this.#under > 0) { this.#under += dt; this.#shame += dt; }
      else { this.#under = 0; this.#shame = share >= 0.9 ? 0 : Math.max(0, this.#shame - dt / 2); }
      this.#slow = share < 0.88 || share < 0.92 && this.#slow > 0 ? this.#slow + dt : 0;
      const over = s.power / high;
      this.#fast = over > 1.15 || over > 1.1 && this.#fast > 0 ? this.#fast + dt : 0;
      this.#good = share >= 0.92 && over <= 1.1 ? this.#good + dt : 0;
    } else this.#under = this.#shame = this.#slow = this.#fast = this.#good = 0;

    const working = s.power === null ? s.pace >= s.ftp * 0.6 : s.power >= s.ftp * 0.5;
    const grinding = counts && working && s.cadence !== null && s.cadence > 0 && s.cadence < (this.#grind > 0 ? 65 : 60);
    this.#grind = grinding ? this.#grind + dt : 0;
  }

  #decide(s: RideState): Order | null {
    const quiet = this.#now - this.#spoke, b = s.block;
    if (this.#fresh && quiet >= INTERRUPT) {
      this.#fresh = false;
      if (Math.abs(s.pace - this.#before) < s.ftp * 0.05) return null; // hardly a change
      return s.pace > this.#before ? this.#say(s, 'hard', 'pushing', 'shout', 'whistle') : this.#say(s, 'easy', 'calm', 'ride', 'whistle');
    }
    if (this.#fresh || quiet < GAP) return null;

    const jump = !!b && b.nextPace !== null && b.nextPace >= s.pace * 1.15 && this.#warned !== b.index;
    if (jump && b.remaining <= 5 && b.remaining > 1) {
      this.#warned = b.index;
      return this.#say(s, 'warning', 'pushing', 'point', 'drum');
    }
    if (this.#under >= 8 && this.#now >= this.#insultAt) {
      const level = this.#shame < 30 ? 1 : this.#shame < 60 ? 2 : 3;
      this.#insultAt = this.#now + 10 + this.#random() * 3.5;
      this.#told = s.power;
      const gesture = this.#random() < 0.7 ? 'point' : this.#random() < 0.6 ? 'shout' : 'facepalm';
      return level === 1 ? this.#say(s, 'insult1', 'pushing', gesture)
        : level === 2 ? this.#say(s, 'insult2', 'furious', gesture) : this.#say(s, 'insult3', 'furious', gesture, 'airhorn');
    }
    if (jump && b.remaining <= 5 + GAP && b.remaining > 5) return null; // keeps the warning free to come on time

    if (this.#slow >= 10 && !this.#under && this.#due('nudge')) {
      this.#told = s.power;
      return this.#say(s, 'nudge', 'pushing', this.#random() < 0.5 ? 'point' : 'beckon');
    }
    if (this.#fast >= 10 && this.#due('tooHard')) return this.#say(s, 'tooHard', 'pushing', 'point');
    if (this.#grind >= 8 && !this.#under && this.#due('cadence')) return this.#say(s, 'cadence', 'pushing', 'point');

    const left = s.left ?? Infinity;
    // Not when it is long past, as in very short rides, since the lines say "one minute".
    if (!this.#minuteDone && s.progress > 0.5 && left <= 60 && left >= 45) {
      this.#minuteDone = this.#tenthDone = true;
      return this.#say(s, 'lastMinute', 'pushing', 'shout', 'drum');
    }
    if (!this.#tenthDone && s.progress >= 0.9 && s.progress < 1) {
      this.#tenthDone = true;
      return this.#say(s, 'lastTenth', 'pushing', 'shout');
    }
    if (s.kind === 'route' && this.#climbing && this.#due('steep')) {
      this.#climbing = false;
      return this.#say(s, 'steep', 'pushing', 'point');
    }
    if (this.#told !== null && this.#good >= 3) {
      const earned = s.power !== null && s.power > this.#told * 1.1; // not when only the pace came down
      this.#told = null;
      if (earned) return this.#say(s, 'recovered', 'proud', 'clap', 'cheer');
    }
    if (this.#under || quiet < this.#patience) return null;
    if (this.#good >= 20 && this.#due('praise')) return this.#say(s, 'praise', 'proud', 'clap');
    return this.#say(s, 'idle', 'calm', this.#random() < 0.3 ? 'point' : 'ride');
  }

  #due(topic: Topic) { return this.#now - (this.#topics.get(topic) ?? -Infinity) >= (DUE[topic] ?? 0); }

  #say(s: RideState, topic: Topic, mood: Mood, gesture: Gesture, sound?: Sound): Order {
    this.#spoke = this.#now;
    this.#topics.set(topic, this.#now);
    this.#patience = 18 + this.#random() * 7;
    const say = this.#line(topic).replace('{pace}', watts(s.pace)).replace('{next}', watts(s.block?.nextPace ?? s.pace))
      .replace('{slope}', `${Math.round(s.slope * 100)} percent`);
    return sound ? { say, mood, gesture, sound } : { say, mood, gesture };
  }

  #line(topic: Topic): string {
    let pool = this.#pools.get(topic);
    if (!pool?.length) this.#pools.set(topic, pool = [...LINES[topic]]);
    let i = Math.min(Math.floor(this.#random() * pool.length), pool.length - 1);
    if (pool[i] === this.#last.get(topic)) i = (i + 1) % pool.length; // a refilled pool must not begin with the line just used
    const [line] = pool.splice(i, 1);
    this.#last.set(topic, line);
    return line;
  }
}

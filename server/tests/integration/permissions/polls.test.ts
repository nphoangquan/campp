/**
 * @file polls.test.ts
 * @description Integration test cho poll: tạo (kiểm tra dữ liệu và quyền), bình chọn một / nhiều lựa chọn,
 * đổi và rút phiếu, kết thúc sớm, poll đã kết thúc không nhận phiếu, poll không sửa được.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

import { Message } from '../../../src/models/Message';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World, type Who } from '../../helpers/world';

let w: World;
const create = (who: Who, body: object) => as(w, who).post(`/api/channels/${w.general}/polls`, body);
const vote = (who: Who, id: string, optionIds: string[]) =>
  as(w, who).post(`/api/channels/messages/${id}/poll/vote`, { optionIds });
const base = { question: 'Pizza or pho?', options: ['Pizza', 'Pho', 'Both'], durationHours: 24 };

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('creating polls', () => {
  it('checks the question, answers and duration', async () => {
    expect((await create('member', { ...base, options: ['Only one'] })).status).toBe(400);
    expect((await create('member', { ...base, options: ['Same', 'same'] })).status).toBe(400);
    expect((await create('member', { ...base, durationHours: 5 })).status).toBe(400);
    expect((await create('member', { ...base, question: ' ' })).status).toBe(400);
  });

  it('needs to be in the server', async () => {
    expect((await create('outsider', base)).status).toBe(404);
  });

  it('posts a poll message with empty tallies', async () => {
    const res = await create('member', base);
    expect(res.status).toBe(201);
    expect(res.body.message.type).toBe('poll');
    expect(res.body.message.content).toBe('Pizza or pho?');
    expect(res.body.message.poll.options.map((o: { votes: string[] }) => o.votes.length)).toEqual([0, 0, 0]);
  });
});

describe('voting', () => {
  let id: string;
  let opts: string[];
  beforeAll(async () => {
    const res = await create('member', base);
    id = res.body.message._id;
    opts = res.body.message.poll.options.map((o: { _id: string }) => o._id);
  });

  it('takes one answer per person on a single-choice poll', async () => {
    expect((await vote('admin', id, [opts[0], opts[1]])).status).toBe(400);
    expect((await vote('admin', id, [opts[0]])).status).toBe(200);
    const res = await vote('admin', id, [opts[1]]); // changing moves the vote
    expect(res.body.message.poll.options.map((o: { votes: string[] }) => o.votes)).toEqual([[], [w.ids.admin], []]);
  });

  it('removes a vote with an empty list, and refuses unknown answers', async () => {
    const res = await vote('admin', id, []);
    expect(res.body.message.poll.options.every((o: { votes: string[] }) => o.votes.length === 0)).toBe(true);
    expect((await vote('admin', id, ['0123456789abcdef01234567'])).status).toBe(400);
  });

  it('lets people pick several answers when allowed', async () => {
    const multi = await create('member', { ...base, allowMultiple: true });
    const ids = multi.body.message.poll.options.map((o: { _id: string }) => o._id);
    const res = await vote('mod', multi.body.message._id, [ids[0], ids[2]]);
    expect(res.status).toBe(200);
    expect(res.body.message.poll.options.map((o: { votes: string[] }) => o.votes.length)).toEqual([1, 0, 1]);
  });

  it('cannot be edited into a different question', async () => {
    expect((await as(w, 'member').patch(`/api/channels/messages/${id}`, { content: 'Changed?' })).status).toBe(400);
  });
});

describe('ending', () => {
  it('lets only the author or a moderator end it, then stops votes', async () => {
    const res = await create('member', base);
    const id = res.body.message._id;
    const opt = res.body.message.poll.options[0]._id;
    expect((await as(w, 'target').post(`/api/channels/messages/${id}/poll/end`)).status).toBe(403);
    expect((await as(w, 'mod').post(`/api/channels/messages/${id}/poll/end`)).status).toBe(200);
    expect((await vote('target', id, [opt])).status).toBe(400);
  });

  it('stops votes once the time is up', async () => {
    const res = await create('member', base);
    await Message.updateOne({ _id: res.body.message._id }, { 'poll.endsAt': new Date(Date.now() - 1000) });
    expect((await vote('target', res.body.message._id, [res.body.message.poll.options[0]._id])).status).toBe(400);
  });
});

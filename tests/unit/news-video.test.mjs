import test from 'node:test';
import assert from 'node:assert/strict';
import { describeNewsVideo } from '../../app/lib/news-video.ts';

test('YouTube metadata builds a privacy-friendly nocookie embed', () => {
  const video = describeNewsVideo({
    videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    videoProvider: 'youtube',
    videoId: 'dQw4w9WgXcQ',
    videoThumbnail: null,
  });
  assert.ok(video);
  assert.equal(video.provider, 'youtube');
  assert.match(video.embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/);
  assert.equal(video.thumbnailUrl, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
});

test('Vimeo metadata builds the player embed', () => {
  const video = describeNewsVideo({
    videoUrl: 'https://vimeo.com/123456789',
    videoProvider: 'vimeo',
    videoId: '123456789',
  });
  assert.ok(video);
  assert.equal(video.provider, 'vimeo');
  assert.equal(video.embedUrl, 'https://player.vimeo.com/video/123456789?autoplay=1');
});

test('direct file video is accepted only for mp4/webm HTTPS URLs', () => {
  const mp4 = describeNewsVideo({
    videoUrl: 'https://cdn.example.com/sermons/week1.mp4',
    videoProvider: 'file',
  });
  assert.ok(mp4);
  assert.equal(mp4.embedUrl, 'https://cdn.example.com/sermons/week1.mp4');

  const webm = describeNewsVideo({
    videoUrl: 'https://cdn.example.com/sermons/week1.webm#t=10',
    videoProvider: 'file',
  });
  assert.ok(webm);

  const wrongExtension = describeNewsVideo({
    videoUrl: 'https://cdn.example.com/sermons/week1.mov',
    videoProvider: 'file',
  });
  assert.equal(wrongExtension, null);
});

test('incomplete or unsafe metadata degrades to no player', () => {
  assert.equal(describeNewsVideo({}), null);
  assert.equal(describeNewsVideo({ videoUrl: null }), null);
  assert.equal(describeNewsVideo({ videoUrl: 'http://insecure.example.com/v.mp4', videoProvider: 'file' }), null);
  assert.equal(describeNewsVideo({ videoUrl: 'https://www.youtube.com/watch?v=x', videoProvider: 'youtube' }), null);
  assert.equal(describeNewsVideo({ videoUrl: 'https://vimeo.com/1', videoProvider: 'bogus', videoId: '1' }), null);
  assert.equal(describeNewsVideo({ videoUrl: 'javascript:alert(1)', videoProvider: 'file' }), null);
});

<?php
/**
 * A story card, as live builds it on the home page and on the stories index.
 *
 * The shape matters more than it looks. Four of live's own rules only reach a
 * card built this way:
 *
 *   .post-item__title            height: 4em; overflow: hidden; position: relative
 *   .post-item__title h5         -webkit-line-clamp: 3; padding-right: 8.33vw
 *   .post-item__title .arrow-icon  position: absolute; right: 0; top: 0
 *   .post-item__thumb            margin-bottom: 1.25vw; overflow: hidden
 *
 * The title block is what makes a row of cards line up: every one is clamped to
 * the same 4em whatever the title's length, with the heading clipped to three
 * lines and the arrow parked in the space the padding leaves for it. An earlier
 * version put the class straight on the heading and left the arrow out, so the
 * clamp applied to the heading itself, the line-clamp rule never matched, and
 * the cards took whatever height their titles wanted: 33, 67 and 33px against
 * live's uniform 100px.
 *
 * Live carries no date on a story card, so neither does this.
 *
 * @var WP_Post $story
 */

declare(strict_types=1);

$story = $story ?? get_post();

if (!$story instanceof WP_Post) {
    return;
}

$thumb = (int) get_post_thumbnail_id($story);

// The summary is whatever the post has. Live shows a hand-written paragraph on
// some cards and nothing on others, so an empty one leaves the block out
// rather than printing an empty paragraph.
$summary = trim((string) get_the_excerpt($story));
?>
<div class="post-item margin-bottom reveal">
    <a href="<?php echo esc_url((string) get_permalink($story)); ?>">
        <div class="post-item__title txt-medium txt-uppercase">
            <h5><?php echo esc_html($story->post_title); ?></h5>
            <?php echo davidson_arrow(); ?>
        </div>

        <?php if ($thumb) : ?>
            <?php
            // Live keeps each story's own shape here, unlike the full-bleed
            // figures in the bands above, which it crops to 16:9 whatever the
            // file is. Its own cards run from 75% to 125%.
            $meta = wp_get_attachment_metadata($thumb);
            $ratio = (!empty($meta['width']) && !empty($meta['height']))
                ? ($meta['height'] / $meta['width']) * 100
                : 66.6667;
            ?>
            <div class="post-item__thumb">
                <figure class="reveal">
                    <picture class="img-wrapper" style="padding-bottom: <?php echo esc_attr(number_format($ratio, 4, '.', '')); ?>%">
                        <?php
                        echo wp_get_attachment_image($thumb, 'davidson-wide', false, [
                            'alt'     => davidson_alt($thumb),
                            'loading' => 'lazy',
                        ]);
                        ?>
                    </picture>
                </figure>
            </div>
        <?php endif; ?>

        <?php if ($summary !== '') : ?>
            <div class="post-item__summary txt-medium">
                <p><?php echo esc_html($summary); ?></p>
            </div>
        <?php endif; ?>
    </a>
</div>

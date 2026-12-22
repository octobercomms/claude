<?php
/**
 * A project card, as used on year pages and the archive.
 *
 * @var WP_Post $post
 */

declare(strict_types=1);

$project_year = (string) get_post_meta(get_the_ID(), 'project_year', true);
$studio = (string) get_post_meta(get_the_ID(), 'studio', true);
$terms = get_the_terms(get_the_ID(), 'award');
$award = ($terms && !is_wp_error($terms)) ? $terms[0] : null;
?>
<article <?php post_class('post-item post-item-results'); ?>>
    <a class="post-item__link" href="<?php the_permalink(); ?>">
        <?php if (has_post_thumbnail()) : ?>
            <figure class="post-item__image">
                <?php
                the_post_thumbnail('large', [
                    'alt'     => davidson_alt((int) get_post_thumbnail_id()),
                    'loading' => 'lazy',
                ]);
                ?>
            </figure>
        <?php endif; ?>

        <h3 class="post-item__title txt-medium txt-uppercase"><?php the_title(); ?></h3>

        <?php if ($studio !== '') : ?>
            <p class="post-item__studio txt-small"><?php echo esc_html($studio); ?></p>
        <?php endif; ?>

        <?php if ($award) : ?>
            <p class="post-item__award txt-small txt-uppercase">
                <?php echo esc_html($award->name); ?><?php echo $project_year !== '' ? ' ' . esc_html($project_year) : ''; ?>
            </p>
        <?php endif; ?>
    </a>
</article>

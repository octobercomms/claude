<?php
/**
 * Fallback template, and the stories index.
 */

declare(strict_types=1);

get_header();
?>

<section class="columns columns--right wrapper margin-bottom">
    <h1 class="txt-large txt-uppercase">
        <?php
        if (is_home()) {
            echo 'Stories';
        } elseif (is_search()) {
            printf('Results for %s', esc_html(get_search_query()));
        } elseif (is_archive()) {
            echo esc_html(get_the_archive_title());
        } else {
            echo esc_html(get_bloginfo('name'));
        }
        ?>
    </h1>
</section>

<?php if (have_posts()) : ?>
    <section class="posts wrapper margin-bottom">
        <?php while (have_posts()) : the_post(); ?>
            <?php
            $story = get_post();
            require get_theme_file_path('template-parts/card-story.php');
            ?>
        <?php endwhile; ?>
    </section>

    <?php
    // Live's /stories is one column of every post with no pagination, which is
    // what the theme now serves. This is left here for the case where someone
    // sets a page size in Settings: with one page paginate_links returns
    // nothing, and an empty <nav> announced to a screen reader is worse than
    // no <nav> at all, so the element only exists when there is something in it.
    $pages = (string) paginate_links([
        'prev_text' => 'Previous',
        'next_text' => 'Next',
    ]);
    ?>
    <?php if ($pages !== '') : ?>
        <nav class="pagination wrapper margin-bottom" aria-label="Stories">
            <?php echo wp_kses_post($pages); ?>
        </nav>
    <?php endif; ?>
<?php else : ?>
    <section class="wrapper margin-bottom">
        <p class="txt-medium">Nothing found.</p>
        <?php get_search_form(); ?>
    </section>
<?php endif; ?>

<?php get_footer();

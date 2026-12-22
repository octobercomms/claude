<?php
/**
 * The project archive: every project across every year, filterable.
 *
 * This is the page the team asked for and the Craft site does not have. There,
 * finding a project means knowing which year it was in and opening that year's
 * page; /stories is a single 20,798 px column of all 34 posts with no
 * pagination, filter or search at all.
 *
 * The filters are plain links that set query vars, so they work without
 * JavaScript and each filtered view has its own URL that can be linked and
 * bookmarked.
 */

declare(strict_types=1);

get_header();

$years = get_posts([
    'post_type'   => 'prize_year',
    'numberposts' => -1,
    'orderby'     => 'name',
    'order'       => 'DESC',
]);

// Not "year" (a WordPress query var, which routes to the date archive) and
// not "prize_year" (the post type name, which routes to a single year page).
$active_year = isset($_GET['yr']) ? sanitize_text_field(wp_unslash((string) $_GET['yr'])) : '';
$active_award = isset($_GET['award']) ? sanitize_key(wp_unslash((string) $_GET['award'])) : '';
$search = isset($_GET['q']) ? sanitize_text_field(wp_unslash((string) $_GET['q'])) : '';

$args = [
    'post_type'      => 'project',
    'posts_per_page' => 24,
    'paged'          => max(1, (int) get_query_var('paged')),
    'meta_key'       => 'project_year',
    'orderby'        => ['meta_value_num' => 'DESC', 'title' => 'ASC'],
];
if ($active_year !== '') {
    $args['meta_query'] = [['key' => 'project_year', 'value' => $active_year]];
}
if ($active_award !== '') {
    $args['tax_query'] = [[
        'taxonomy' => 'award',
        'field'    => 'slug',
        'terms'    => $active_award,
    ]];
}
if ($search !== '') {
    $args['s'] = $search;
}

$query = new WP_Query($args);

/** Build a filter URL, keeping whatever else is already set. */
$filter_url = static function (array $changes): string {
    $params = array_filter(array_merge([
        'yr' => isset($_GET['yr']) ? sanitize_text_field(wp_unslash((string) $_GET['yr'])) : '',
        'award' => isset($_GET['award']) ? sanitize_key(wp_unslash((string) $_GET['award'])) : '',
        'q'     => isset($_GET['q']) ? sanitize_text_field(wp_unslash((string) $_GET['q'])) : '',
    ], $changes), static fn ($v): bool => $v !== '');
    $base = get_post_type_archive_link('project');
    return $params ? add_query_arg($params, $base) : (string) $base;
};
?>

<section class="columns columns--right wrapper margin-bottom">
    <h1 class="txt-large txt-uppercase">All projects</h1>
    <div class="txt-medium">
        <p>Every entry shortlisted for The Davidson Prize since 2021.</p>
    </div>
</section>

<section class="wrapper margin-bottom">
    <form class="form filters" role="search" method="get" action="<?php echo esc_url((string) get_post_type_archive_link('project')); ?>">
        <label class="screen-reader-text" for="project-search">Search projects</label>
        <input class="form__input" id="project-search" type="search" name="q" value="<?php echo esc_attr($search); ?>" placeholder="Search projects">
        <?php if ($active_year !== '') : ?>
            <input type="hidden" name="yr" value="<?php echo esc_attr($active_year); ?>">
        <?php endif; ?>
        <?php if ($active_award !== '') : ?>
            <input type="hidden" name="award" value="<?php echo esc_attr($active_award); ?>">
        <?php endif; ?>
        <button class="button" type="submit">Search</button>
    </form>

    <nav class="filters txt-small txt-uppercase" aria-label="Filter by year">
        <a class="button<?php echo $active_year === '' ? ' button--active' : ''; ?>"
           href="<?php echo esc_url($filter_url(['yr' => ''])); ?>"
           <?php echo $active_year === '' ? 'aria-current="true"' : ''; ?>>All years</a>
        <?php foreach ($years as $y) :
            $slug = $y->post_name;
            ?>
            <a class="button<?php echo $active_year === $slug ? ' button--active' : ''; ?>"
               href="<?php echo esc_url($filter_url(['yr' => $slug])); ?>"
               <?php echo $active_year === $slug ? 'aria-current="true"' : ''; ?>><?php echo esc_html($slug); ?></a>
        <?php endforeach; ?>
    </nav>

    <nav class="filters txt-small txt-uppercase" aria-label="Filter by award">
        <a class="button<?php echo $active_award === '' ? ' button--active' : ''; ?>"
           href="<?php echo esc_url($filter_url(['award' => ''])); ?>"
           <?php echo $active_award === '' ? 'aria-current="true"' : ''; ?>>All awards</a>
        <?php foreach (DAVIDSON_AWARDS as $slug => $label) : ?>
            <a class="button<?php echo $active_award === $slug ? ' button--active' : ''; ?>"
               href="<?php echo esc_url($filter_url(['award' => $slug])); ?>"
               <?php echo $active_award === $slug ? 'aria-current="true"' : ''; ?>><?php echo esc_html($label); ?></a>
        <?php endforeach; ?>
    </nav>

    <p class="txt-small results-count" role="status">
        <?php
        printf(
            '%d %s',
            (int) $query->found_posts,
            (int) $query->found_posts === 1 ? 'project' : 'projects'
        );
        ?>
    </p>
</section>

<?php if ($query->have_posts()) : ?>
    <section class="posts wrapper margin-bottom">
        <?php
        while ($query->have_posts()) {
            $query->the_post();
            get_template_part('template-parts/card-project');
        }
        ?>
    </section>

    <nav class="pagination wrapper margin-bottom" aria-label="Projects">
        <?php
        echo wp_kses_post((string) paginate_links([
            'total'     => (int) $query->max_num_pages,
            'current'   => max(1, (int) get_query_var('paged')),
            'add_args'  => array_filter([
                'yr' => $active_year,
                'award' => $active_award,
                'q'     => $search,
            ], static fn ($v): bool => $v !== ''),
            'prev_text' => 'Previous',
            'next_text' => 'Next',
        ]));
        ?>
    </nav>
<?php else : ?>
    <section class="wrapper margin-bottom">
        <p class="txt-medium">No projects match that. <a href="<?php echo esc_url((string) get_post_type_archive_link('project')); ?>">Clear the filters</a>.</p>
    </section>
<?php endif; ?>

<?php
wp_reset_postdata();
get_footer();

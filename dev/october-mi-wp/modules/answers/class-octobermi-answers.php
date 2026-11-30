<?php
/**
 * Answers — a post type for programmatic pages.
 *
 * Why these are not blog posts in a category:
 *
 *   1. They would bury the blog. Forty posts a human wrote against a thousand
 *      generated ones makes the blog useless to read, and the real posts
 *      disappear into it.
 *   2. The URLs read better. /answers/architects/where-do-architects-advertise/
 *      rather than /blog/where-do-architects-advertise/.
 *   3. The taxonomies build the internal link graph. Sector and question type
 *      mean every page links to its siblings and up to its hub without anyone
 *      maintaining it. Orphan pages do not rank, and this is the part most
 *      programmatic builds skip.
 *   4. The archives become hubs worth ranking in their own right, and that is
 *      where internal link equity concentrates.
 *
 * The platform targets this post type by sending `type: omi_answer` to the
 * existing draft route, which already honours a type when post_type_exists()
 * passes.
 *
 * @package OctoberMI
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Answers extends OctoberMI_Module {

	const POST_TYPE = 'omi_answer';
	const TAX_SECTOR = 'omi_sector';
	const TAX_KIND   = 'omi_question_type';

	public function id() {
		return 'answers';
	}

	public function label() {
		return __( 'Answers', 'october-mi' );
	}

	public function description() {
		return __(
			'A separate place for programmatic pages: one per question, grouped by sector and '
			. 'question type, with their own archives. Keeps them out of the blog.',
			'october-mi'
		);
	}

	public function boot() {
		add_action( 'init', array( $this, 'register' ) );
	}

	/**
	 * Flush on activate and deactivate.
	 *
	 * Rewrite rules are cached. Without this the archive 404s until somebody
	 * happens to re-save permalinks, which reads as the feature being broken.
	 */
	public function activate() {
		$this->register();
		flush_rewrite_rules();
	}

	public function deactivate() {
		unregister_post_type( self::POST_TYPE );
		flush_rewrite_rules();
	}

	public function register() {
		register_post_type( self::POST_TYPE, array(
			'labels' => array(
				'name'          => __( 'Answers', 'october-mi' ),
				'singular_name' => __( 'Answer', 'october-mi' ),
				'menu_name'     => __( 'Answers', 'october-mi' ),
				'add_new_item'  => __( 'Add answer', 'october-mi' ),
				'edit_item'     => __( 'Edit answer', 'october-mi' ),
				'search_items'  => __( 'Search answers', 'october-mi' ),
				'not_found'     => __( 'No answers yet.', 'october-mi' ),
			),
			'public'       => true,
			'has_archive'  => 'answers',
			'rewrite'      => array( 'slug' => 'answers', 'with_front' => false ),
			'menu_icon'    => 'dashicons-format-chat',
			'menu_position'=> 59,
			'supports'     => array( 'title', 'editor', 'excerpt', 'thumbnail', 'custom-fields', 'revisions' ),
			// Needed so the block editor and the REST-based tooling can see it.
			'show_in_rest' => true,
			'taxonomies'   => array( self::TAX_SECTOR, self::TAX_KIND ),
		) );

		register_taxonomy( self::TAX_SECTOR, array( self::POST_TYPE ), array(
			'labels' => array(
				'name'          => __( 'Sectors', 'october-mi' ),
				'singular_name' => __( 'Sector', 'october-mi' ),
			),
			'public'            => true,
			'hierarchical'      => false,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			'rewrite'           => array( 'slug' => 'answers', 'with_front' => false ),
		) );

		register_taxonomy( self::TAX_KIND, array( self::POST_TYPE ), array(
			'labels' => array(
				'name'          => __( 'Question types', 'october-mi' ),
				'singular_name' => __( 'Question type', 'october-mi' ),
			),
			'public'            => true,
			'hierarchical'      => false,
			'show_admin_column' => true,
			'show_in_rest'      => true,
			'rewrite'           => array( 'slug' => 'answer-type', 'with_front' => false ),
		) );
	}

	/**
	 * Apply sector and question type to a post.
	 *
	 * Called by the REST route after insert. Terms are created on demand:
	 * the platform knows the sector list and the site does not, and requiring
	 * somebody to pre-create six terms in wp-admin before anything works is a
	 * step that will be forgotten once and then debugged for an hour.
	 *
	 * @param int    $post_id
	 * @param string $sector
	 * @param string $kind
	 */
	public static function apply_terms( $post_id, $sector = '', $kind = '' ) {
		$applied = array();

		foreach ( array( self::TAX_SECTOR => $sector, self::TAX_KIND => $kind ) as $taxonomy => $value ) {
			$value = trim( (string) $value );
			if ( '' === $value || ! taxonomy_exists( $taxonomy ) ) {
				continue;
			}
			// wp_set_object_terms with a string name creates the term if it is
			// missing, which is what we want, but it is explicit here so the
			// behaviour is not a surprise to whoever reads this next.
			$result = wp_set_object_terms( $post_id, $value, $taxonomy, false );
			if ( ! is_wp_error( $result ) ) {
				$applied[ $taxonomy ] = $value;
			} else {
				OctoberMI_Log::warning( 'answers.terms', 'Could not set term', array(
					'taxonomy' => $taxonomy,
					'value'    => $value,
					'error'    => $result->get_error_message(),
				) );
			}
		}

		return $applied;
	}
}

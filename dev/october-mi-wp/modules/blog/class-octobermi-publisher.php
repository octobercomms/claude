<?php
/**
 * Publisher — places a generated article into WordPress as a real post.
 *
 * Security-critical: the model's HTML is NEVER trusted. It is run through wp_kses
 * with a tight article-only allow-list before it is stored, so a prompt-injected or
 * malformed response can't inject script/style/iframe/event handlers.
 *
 * Respects the brief's publish mode: 'draft' (the default — a named author reviews
 * before it goes live) or 'auto' (trusted auto-publish).
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class OctoberMI_Blog_Publisher {

	/**
	 * @param array $gen   Fields from OctoberMI_Blog_Writer::generate().
	 * @param array $brief The active brief.
	 * @return int|WP_Error New post id.
	 */
	public static function create_from_generated( array $gen, array $brief ) {
		$title = sanitize_text_field( (string) $gen['title'] );
		$body  = self::sanitize_body( (string) $gen['body_html'] );
		if ( '' === $title || '' === trim( wp_strip_all_tags( $body ) ) ) {
			return new WP_Error( 'octobermi_publish_empty', __( 'Generated content was empty after sanitisation.', 'october-mi' ) );
		}

		$status = ( isset( $brief['publish_mode'] ) && 'auto' === $brief['publish_mode'] ) ? 'publish' : 'draft';
		$author = self::resolve_author( $brief );

		$postarr = array(
			'post_title'   => $title,
			'post_content' => $body,
			'post_status'  => $status,
			'post_type'    => 'post',
			'post_author'  => $author,
		);
		if ( ! empty( $gen['excerpt'] ) ) {
			$postarr['post_excerpt'] = sanitize_text_field( (string) $gen['excerpt'] );
		}
		if ( ! empty( $gen['slug'] ) ) {
			$postarr['post_name'] = sanitize_title( (string) $gen['slug'] );
		}

		$post_id = wp_insert_post( $postarr, true );
		if ( is_wp_error( $post_id ) ) {
			return $post_id;
		}

		// Flags + metadata the schema layer and admin queue read.
		update_post_meta( $post_id, OctoberMI_Blog_Schema::META_GENERATED, 1 );

		if ( ! empty( $gen['meta_description'] ) ) {
			$desc = sanitize_text_field( (string) $gen['meta_description'] );
			update_post_meta( $post_id, OctoberMI_Blog_Schema::META_METADESC, $desc );
			// Best-effort compatibility with common SEO plugins.
			update_post_meta( $post_id, '_yoast_wpseo_metadesc', $desc );
			update_post_meta( $post_id, 'rank_math_description', $desc );
		}

		if ( ! empty( $gen['faq'] ) && is_array( $gen['faq'] ) ) {
			$faq = array();
			foreach ( $gen['faq'] as $qa ) {
				if ( empty( $qa['q'] ) || empty( $qa['a'] ) ) {
					continue;
				}
				$faq[] = array(
					'q' => sanitize_text_field( (string) $qa['q'] ),
					'a' => sanitize_text_field( (string) $qa['a'] ),
				);
			}
			if ( $faq ) {
				update_post_meta( $post_id, OctoberMI_Blog_Schema::META_FAQ, $faq );
			}
		}

		if ( ! empty( $gen['hero_image_prompt'] ) ) {
			update_post_meta( $post_id, '_octobermi_hero_prompt', sanitize_text_field( (string) $gen['hero_image_prompt'] ) );
		}

		self::assign_category( $post_id, $gen, $brief );

		if ( ! empty( $gen['tags'] ) && is_array( $gen['tags'] ) ) {
			$tags = array_slice( array_filter( array_map( 'sanitize_text_field', $gen['tags'] ) ), 0, 8 );
			if ( $tags ) {
				wp_set_post_tags( $post_id, $tags, false );
			}
		}

		return (int) $post_id;
	}

	/**
	 * File the post under one of the site's own categories.
	 *
	 * Nothing here did this at all until now, so every generated post landed
	 * on WordPress's default term and the blog archive filled up with
	 * Uncategorized while the posts themselves were correctly tagged.
	 *
	 * Three rules, in order:
	 *
	 *   1. The model's choice, but only if it names a category that already
	 *      exists. Matching is case-insensitive and ignores surrounding
	 *      space, because "brand awareness" and "Brand Awareness " are the
	 *      same answer badly typed, not a different one.
	 *   2. Otherwise the brief's default category, if one is set.
	 *   3. Otherwise nothing, and WordPress applies its own default.
	 *
	 * A name that matches nothing NEVER creates a term. An autopilot that
	 * invents taxonomy is a mess that compounds weekly and that nobody is
	 * watching for, which is the whole hazard this module is built around.
	 *
	 * @param int   $post_id
	 * @param array $gen   The generated article fields.
	 * @param array $brief The content brief.
	 */
	private static function assign_category( $post_id, array $gen, array $brief ) {
		$chosen = isset( $gen['category'] ) ? trim( (string) $gen['category'] ) : '';
		$term   = '' !== $chosen ? get_term_by( 'name', $chosen, 'category' ) : false;

		// get_term_by() is already case-insensitive on name in core, but it
		// will not forgive a stray space or a smart apostrophe, so fall back
		// to comparing against the same list the prompt offered.
		if ( ! $term && '' !== $chosen ) {
			foreach ( OctoberMI_Blog_Writer::category_names() as $name ) {
				if ( 0 === strcasecmp( trim( $name ), $chosen ) ) {
					$term = get_term_by( 'name', $name, 'category' );
					break;
				}
			}
		}

		if ( ! $term || is_wp_error( $term ) ) {
			// Worth a line in the log. A post filed under Uncategorized is the
			// visible symptom of a model answer nobody saw, and without this
			// the only evidence is the archive page.
			if ( '' !== $chosen ) {
				OctoberMI_Log::error( 'blog.category', 'Category not matched', array( 'returned' => $chosen ) );
			}
			/*
			 * Recorded BEFORE the fallback is applied, which is the whole
			 * point. The miss is a statement about the taxonomy — the writer
			 * was shown every category this site has and none of them fitted
			 * — not about where the post ended up. The fallback is a holding
			 * pen, so filing a post there answers the question "where does
			 * this go" and leaves "should something else exist" untouched.
			 *
			 * Recording after it, as this did at first, meant the gap could
			 * only ever be found on a site that had left the Category setting
			 * alone. Every site that followed the brief's own advice and set a
			 * fallback was silently exempt, and those are the established,
			 * well-run sites the gap was written for.
			 */
			OctoberMI_Blog_Module::record_category_miss( $post_id );

			if ( ! empty( $brief['default_category'] ) ) {
				$fallback = get_term( (int) $brief['default_category'], 'category' );
				if ( $fallback && ! is_wp_error( $fallback ) ) {
					wp_set_post_terms( $post_id, array( (int) $fallback->term_id ), 'category', false );
				}
			}
			return;
		}

		wp_set_post_terms( $post_id, array( (int) $term->term_id ), 'category', false );
	}

	/** Pick the byline: the brief's author, else the post's default fallback. */
	private static function resolve_author( array $brief ) {
		if ( ! empty( $brief['author_id'] ) && get_userdata( (int) $brief['author_id'] ) ) {
			return (int) $brief['author_id'];
		}
		$admins = get_users( array( 'role' => 'administrator', 'number' => 1, 'fields' => 'ID' ) );
		return ! empty( $admins ) ? (int) $admins[0] : 0;
	}

	/** Tight, article-only HTML allow-list. */
	private static function sanitize_body( $html ) {
		$allowed = array(
			'h2'         => array( 'id' => true ),
			'h3'         => array( 'id' => true ),
			'p'          => array(),
			'ul'         => array(),
			'ol'         => array(),
			'li'         => array(),
			'strong'     => array(),
			'em'         => array(),
			'a'          => array( 'href' => true, 'title' => true, 'rel' => true ),
			'blockquote' => array( 'cite' => true ),
			'table'      => array(),
			'thead'      => array(),
			'tbody'      => array(),
			'tr'         => array(),
			'th'         => array( 'scope' => true ),
			'td'         => array(),
			'br'         => array(),
		);
		return wp_kses( (string) $html, $allowed );
	}
}

// The plane. Every shape is a solid around z = 0 that moves in x and y and turns around z.
#pragma once

/// `Sin` of Jolt is exact for small angles only.
static Quat around(float angle) { return Quat::sRotation(Vec3::sAxisZ(), float(std::remainder(double(angle), 2 * 3.14159265358979323846))); }

/// Of a turn around z, from -pi to pi.
static float angleOf(QuatArg q) { return 2 * (q.GetW() < 0 ? ATan2(-q.GetZ(), -q.GetW()) : ATan2(q.GetZ(), q.GetW())); }

static Vec3 across(Reader &r) { float x = r.f(), y = r.f(); return Vec3(x, y, 0); }

struct Side { bool any = false; Vec3 from, to; };
/// Where the face of a solid goes through the plane.
template <class Points> static Side cut(const Points &face) {
	Side side;
	if (face.size() == 2) return { true, Vec3(face[0].GetX(), face[0].GetY(), 0), Vec3(face[1].GetX(), face[1].GetY(), 0) };
	for (uint i = 0, n = uint(face.size()), found = 0; i < n; i++) {
		Vec3 a = face[i], b = face[(i + 1) % n];
		if ((a.GetZ() < 0) == (b.GetZ() < 0)) continue;
		Vec3 p = a + (b - a) * (a.GetZ() / (a.GetZ() - b.GetZ()));
		p.SetZ(0);
		if (found++ == 0) side.from = p;
		else { side.to = p; side.any = true; break; }
	}
	return side;
}

/// A convex part of a body, or of the shape of a query, with places relative to the base of the hits.
struct Leaf {
	TransformedShape of;
	SubShapeID rest;
	ConvexShape::SupportBuffer buffer;
	const ConvexShape::Support *support;
	Leaf(const Shape *shape, SubShapeID part, Vec3Arg at, QuatArg turn) : of(shape->GetSubShapeTransformedShape(part, at, turn, Vec3::sOne(), rest)) {
		support = static_cast<const ConvexShape *>(of.mShape.GetPtr())->GetSupportFunction(ConvexShape::ESupportMode::IncludeConvexRadius, buffer, Vec3::sOne());
	}
	Leaf(const Body &body, SubShapeID part, RVec3Arg base) : Leaf(body.GetShape(), part, Vec3(body.GetCenterOfMassPosition() - base), body.GetRotation()) {}
	Leaf(const Leaf &) = delete;
	bool capsule() const { return of.mShape->GetSubType() == EShapeSubType::Capsule; }
	bool round() const { return capsule() || of.mShape->GetSubType() == EShapeSubType::Sphere; }
	/// The point that is furthest along `way`.
	Vec3 far(Vec3Arg way) const {
		Vec3 p = of.mShapePositionCOM + of.mShapeRotation * support->GetSupport(of.mShapeRotation.Conjugated() * way);
		p.SetZ(0);
		return p;
	}
	Side side(Vec3Arg way, Shape::SupportingFace &face) const {
		if (!capsule()) of.GetSupportingFace(rest, -way, Vec3::sZero(), face);
		else if (Vec3 out = of.mShapeRotation.RotateAxisX(); abs(out.Dot(way)) > 0.985f * way.Length()) {
			// Jolt gives the line only within one degree. With a point in its place, a pile of thin ones sinks into itself.
			const CapsuleShape *shape = static_cast<const CapsuleShape *>(of.mShape.GetPtr());
			Vec3 middle = of.mShapePositionCOM + out * (out.Dot(way) < 0 ? -shape->GetRadius() : shape->GetRadius()), along = of.mShapeRotation.RotateAxisY() * shape->GetHalfHeightOfCylinder();
			// As wide as the solid, because Jolt does not clip one line with another.
			Vec3 wide(0, 0, shape->GetRadius());
			for (Vec3 p : { middle - along - wide, middle + along - wide, middle + along + wide, middle - along + wide }) face.push_back(p);
		}
		return cut(face);
	}
	/// The normals of its straight sides.
	template <class Use> void ways(const Use &use) const {
		auto turned = [&](Vec3Arg way) { use(of.mShapeRotation * way); };
		switch (of.mShape->GetSubType()) {
		case EShapeSubType::Box: for (float s : { 1.0f, -1.0f }) { turned(Vec3(s, 0, 0)); turned(Vec3(0, s, 0)); } break;
		case EShapeSubType::Capsule: for (float s : { 1.0f, -1.0f }) turned(Vec3(s, 0, 0)); break;
		case EShapeSubType::ConvexHull: for (const Plane &plane : static_cast<const ConvexHullShape *>(of.mShape.GetPtr())->GetPlanes()) if (abs(plane.GetNormal().GetZ()) < 0.1f) turned(plane.GetNormal()); break;
		default: break;
		}
	}
};

/// Deep in each other, two solids may come apart sooner along z, as two sticks that cross. In the plane the shortest way out is over a side of one of them.
static void flatten(CollideShapeResult &r, const Leaf &a, const Leaf &b) {
	bool leaves = abs(r.mPenetrationAxis.GetZ()) > 0.02f * r.mPenetrationAxis.Length();
	r.mPenetrationAxis.SetZ(0);
	r.mContactPointOn1.SetZ(0);
	r.mContactPointOn2.SetZ(0);
	if (!leaves) return;
	float least = FLT_MAX;
	auto over = [&](Vec3Arg n, bool own) {
		Vec3 p = a.far(-n), q = b.far(n);
		float deep = (q - p).Dot(n);
		if (deep >= least) return;
		least = r.mPenetrationDepth = deep;
		r.mPenetrationAxis = -n;
		r.mContactPointOn1 = own ? q - n * deep : p;
		r.mContactPointOn2 = own ? q : p + n * deep;
	};
	b.ways([&](Vec3Arg n) { over(n, false); });
	a.ways([&](Vec3Arg n) { over(-n, true); });
	if (least == FLT_MAX || r.mShape1Face.empty()) return;
	r.mShape1Face.clear();
	r.mShape2Face.clear();
	a.side(r.mPenetrationAxis, r.mShape1Face);
	b.side(-r.mPenetrationAxis, r.mShape2Face);
}

/**
 * Tells the corners and sides that are part of the outline of the ground from those that are hidden, where tiles or the
 * pieces of an outline lie side by side. A body that slides over the ground would catch on the hidden ones.
 *
 * What touches the ground from outside lies on one side of a line. So where something solid is on that side too, close to
 * the point, the contact is one that cannot be. The ground is all that does not give way: fixed, kinematic and held bodies.
 * What moves over fixed ground, as a door over a floor, hides nothing of it. Nor does
 * one that has swallowed the body. But nothing may be pushed out into what is fixed.
 */
struct Outline {
	const PhysicsSystem &system;
	/// The body that touches the ground, and the ground that it touches.
	const Body &a, &b;
	/// The hits and all points here are relative to it.
	RVec3 base;
	/// In the middle of a step, kinematic bodies that move have done so and the tree of the bodies does not know it yet.
	bool moved;
	/// How far to look along the line and over it. The first is more than the corners of a tile are rounded, the second is more than the error of a coordinate up to about 2 km.
	static constexpr float cAlong = 0.03f, cOver = 2e-4f, cInset = 1e-3f;
	/// Also what lies this far behind a side hides it, so a gap of a millimetre between two tiles is none.
	static constexpr float cGap = 1.5e-3f;
	static constexpr float cSame = 0.99995f;
	/// Two parts of the ground move alike below this difference, in metres per second.
	static constexpr float cAlike = 1e-2f;

	struct Any final : CollidePointCollector {
		bool met = false;
		void AddHit(const CollidePointResult &) override { met = true; ForceEarlyOut(); }
	};
	static bool met(const Body &body, RVec3Arg at) {
		Any any;
		body.GetTransformedShape().CollidePoint(at, any);
		return any.met;
	}
	bool ground(Vec3Arg at) const {
		Any any;
		struct Still final : BodyFilter {
			const Outline &of;
			RVec3 at;
			Still(const Outline &of, RVec3Arg at) : of(of), at(at) {}
			bool ShouldCollideLocked(const Body &c) const override {
				if (c.IsDynamic() || c.IsSensor() || !of.a.GetCollisionGroup().CanCollide(c.GetCollisionGroup())) return false;
				if (c.IsStatic()) return true;
				if (of.moved && !(c.GetLinearVelocity().IsNearZero() && c.GetAngularVelocity().IsNearZero())) return false;
				return (c.GetPointVelocity(at) - of.b.GetPointVelocity(at)).LengthSq() < Square(cAlike) && !met(c, of.a.GetCenterOfMassPosition());
			}
		} still(*this, base + at);
		system.GetNarrowPhaseQueryNoLock().CollidePoint(base + at, any, {}, {}, still);
		return any.met;
	}
	/// Whether a contact at `p`, with `up` away from the ground, is on the outline.
	bool real(const CollideShapeResult &r, Vec3Arg p, Vec3Arg up) const {
		Vec3 along(-up.GetY(), up.GetX(), 0), over = p + up * cOver;
		Side side = cut(r.mShape2Face);
		Vec3 face = side.any ? (side.to - side.from).NormalizedOr(Vec3::sZero()) : Vec3::sZero();
		if (abs(face.Dot(along)) < cSame) {
			float far = min(cAlong, 0.25f * min(b.GetWorldSpaceBounds().GetSize().GetX(), b.GetWorldSpaceBounds().GetSize().GetY()));
			return !ground(over + along * far) && !ground(over - along * far);
		}
		// Against a side, some of what they share has to be free. The rest may be behind a lower neighbour.
		over = p + up * cGap;
		if (!ground(over)) return true;
		Side own = cut(r.mShape1Face);
		if (!own.any) return false;
		float low = min(side.from.Dot(along), side.to.Dot(along)), high = max(side.from.Dot(along), side.to.Dot(along));
		float one = own.from.Dot(along), two = own.to.Dot(along), at = p.Dot(along);
		low = max(low, min(one, two)) + cInset;
		high = min(high, max(one, two)) - cInset;
		if (low >= high) return false;
		for (float x : { low, high, 0.5f * (low + high) }) if (!ground(over + along * (x - at))) return true;
		return false;
	}
	/// Make a contact that cannot be one with a side of the ground that is there. False when there is none.
	/// `ahead` is a hit that a sweep meets on its way: only its normal counts.
	bool mend(CollideShapeResult &r, const Leaf &own, const Leaf &part, bool ahead = false) const {
		// What is round has no corners to hide. Where it goes into other ground there is a groove, and it has to hold what lies in it.
		if (part.round()) return true;
		Vec3 up = -r.mPenetrationAxis.NormalizedOr(Vec3::sZero());
		if (up != Vec3::sZero() && real(r, r.mContactPointOn2, up)) return true;
		// What is all in the ground has to come out somewhere.
		bool swallowed = !moved && met(b, a.GetCenterOfMassPosition());
		float least = FLT_MAX;
		Vec3 out = Vec3::sZero(), at = Vec3::sZero();
		part.ways([&](Vec3Arg n) {
			// Not through to the other side of the ground: against the push, or over a side that the body does not stick out of.
			if (!swallowed && n.Dot(up) < -0.1f) return;
			Shape::SupportingFace face;
			Side side = part.side(n, face);
			if (!side.any) return;
			Vec3 low = own.far(-n), p = ahead ? r.mContactPointOn2 : low, line = side.to - side.from;
			float deep = (side.from - p).Dot(n), length = line.Length();
			if (deep >= least || (!swallowed && deep > (own.far(n)
 - low).Dot(n)) || length < 4 * cInset) return;
			line /= length;
			if (ground(side.from + line * Clamp((p - side.from).Dot(line), cInset, length - cInset) + n * cGap)) return;
			least = deep;
			out = n;
			at = p;
		});
		if (least == FLT_MAX) return false;
		r.mPenetrationAxis = -out;
		if (ahead) return true;

		r.mPenetrationDepth = least;
		r.mContactPointOn1 = at;
		r.mContactPointOn2 = at + out * least;
		r.mShape1Face.clear();
		r.mShape2Face.clear();
		own.side(-out, r.mShape1Face);
		part.side(out, r.mShape2Face);
		return true;
	}
};

/// The contacts of two bodies in the plane, on the outline of the ground and with one point for each line that they touch along.
struct Flat final : CollideShapeCollector {
	CollideShapeCollector &next;
	const Outline &outline;
	bool ground;
	float reach;
	Flat(CollideShapeCollector &next, const Outline &outline, float reach)
		: CollideShapeCollector(next), next(next), outline(outline), ground(outline.a.IsDynamic() && !outline.b.IsDynamic() && !outline.b.IsSensor() && !outline.a.IsSensor()), reach(reach) {}
	void AddHit(const CollideShapeResult &hit) override {
		CollideShapeResult r = hit;
		Leaf a(outline.a, r.mSubShapeID1, outline.base), b(outline.b, r.mSubShapeID2, outline.base);
		flatten(r, a, b);
		if (ground && (!outline.mend(r, a, b) || r.mPenetrationDepth < -reach)) return;
		if (r.mPenetrationAxis.IsNearZero(1e-16f)) {
			Vec3 way(outline.b.GetCenterOfMassPosition() - outline.a.GetCenterOfMassPosition());
			way.SetZ(0);
			r.mPenetrationAxis = way.NormalizedOr(Vec3::sAxisY());
		}
		if (a.capsule()) { r.mShape1Face.clear(); a.side(r.mPenetrationAxis, r.mShape1Face); }
		if (b.capsule()) { r.mShape2Face.clear(); b.side(-r.mPenetrationAxis, r.mShape2Face); }
		if (Side one = cut(r.mShape1Face); one.any && r.mShape2Face.size() > 2) {
			r.mShape1Face.clear();
			r.mShape1Face.push_back(one.from);
			r.mShape1Face.push_back(one.to);
		}
		next.AddHit(r);
		UpdateEarlyOutFraction(next.GetEarlyOutFraction());
	}
};

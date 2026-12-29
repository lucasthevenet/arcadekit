// The plane. Every shape is a solid around z = 0 that moves in x and y and turns around z.
#pragma once

static Quat around(float angle) { return Quat::sRotation(Vec3::sAxisZ(), angle); }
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

/**
 * Tells the corners and sides that are part of the outline of the ground from those that are hidden, where tiles or the
 * pieces of an outline lie side by side. A body that slides over the ground would catch on the hidden ones.
 *
 * What touches the ground from outside lies on one side of a line. So where something solid is on that side too, close to
 * the point, the contact is one that cannot be. The ground is all that does not give way: fixed, kinematic and held bodies.
 */
struct Outline {
	const PhysicsSystem &system;
	/// The body that touches the ground, and the ground that it touches.
	const Body &a, &b;
	/// The hits and all points here are relative to it.
	RVec3 base;
	/// In the middle of a step, kinematic bodies have moved and the tree of the bodies does not know it yet.
	bool moved;
	/// How far to look along the line and over it. The second is more than the error of a coordinate up to about 2 km.
	static constexpr float cAlong = 0.01f, cOver = 2e-4f, cInset = 1e-3f;
	/// Also what lies this far behind a side hides it, so a gap of a millimetre between two tiles is none.
	static constexpr float cGap = 1.5e-3f;
	static constexpr float cSame = 0.99995f;

	bool ground(Vec3Arg at) const {
		struct Any final : CollidePointCollector {
			bool met = false;
			void AddHit(const CollidePointResult &) override { met = true; ForceEarlyOut(); }
		} any;
		struct Still final : BodyFilter {
			const Body &a;
			bool moved;
			Still(const Body &a, bool moved) : a(a), moved(moved) {}
			bool ShouldCollideLocked(const Body &c) const override { return (moved ? c.IsStatic() : !c.IsDynamic()) && !c.IsSensor() && a.GetCollisionGroup().CanCollide(c.GetCollisionGroup()); }
		} still(a, moved);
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
		return low < high && (!ground(over + along * (low - at)) || !ground(over + along * (high - at)));
	}
	/// Make a contact that cannot be one with a side of the ground that is there. False when there is none.
	bool mend(CollideShapeResult &r) const {
		// Deep in each other, two solids may come apart sooner along z. That is no way out in the plane.
		Vec3 up = -r.mPenetrationAxis.NormalizedOr(Vec3::sZero());
		if (up != Vec3::sZero() && real(r, r.mContactPointOn2, up)) return true;
		SubShapeID rest;
		const Shape *leaf = b.GetShape()->GetLeafShape(r.mSubShapeID2, rest);
		// The ways out of the ground: the sides of what was hit. The nearest one that is on the outline is taken.
		StaticArray<Vec3, 256> ways;
		if (leaf->GetSubType() == EShapeSubType::Box) for (float s : { 1.0f, -1.0f }) { ways.push_back(Vec3(s, 0, 0)); ways.push_back(Vec3(0, s, 0)); }
		else if (leaf->GetSubType() == EShapeSubType::ConvexHull) for (const Plane &plane : static_cast<const ConvexHullShape *>(leaf)->GetPlanes()) if (abs(plane.GetNormal().GetZ()) < 0.1f) ways.push_back(plane.GetNormal());
		SubShapeID none;
		TransformedShape own = a.GetShape()->GetSubShapeTransformedShape(r.mSubShapeID1, Vec3(a.GetCenterOfMassPosition() - base), a.GetRotation(), Vec3::sOne(), none);
		ConvexShape::SupportBuffer buffer;
		const ConvexShape::Support *support = static_cast<const ConvexShape *>(own.mShape.GetPtr())->GetSupportFunction(ConvexShape::ESupportMode::IncludeConvexRadius, buffer, Vec3::sOne());
		Quat turn = own.mShapeRotation;
		bool found = false;
		float depth = 0;
		for (Vec3 way : ways) {
			Vec3 n = b.GetRotation() * way;
			Shape::SupportingFace face;
			b.GetTransformedShape().GetSupportingFace(r.mSubShapeID2, -n, base, face);
			Side side = cut(face);
			if (!side.any) continue;
			Vec3 p = moved ? r.mContactPointOn2 : Vec3(own.mShapePositionCOM) + turn * support->GetSupport(turn.Conjugated() * -n);
			p.SetZ(0);
			Vec3 line = side.to - side.from;
			float length = line.Length();
			if (length < 4 * cInset) continue;
			line /= length;
			Vec3 at = side.from + line * Clamp((p - side.from).Dot(line), cInset, length - cInset);
			if (ground(at + n * cGap)) continue;
			float deep = (side.from - p).Dot(n);
			if (found && deep >= depth) continue;
			found = true;
			depth = deep;
			r.mPenetrationAxis = -n;
			if (moved) continue;
			r.mPenetrationDepth = deep;
			r.mContactPointOn1 = p;
			r.mContactPointOn2 = p + n * deep;
			r.mShape2Face = face;
			r.mShape1Face.clear();
			a.GetTransformedShape().GetSupportingFace(r.mSubShapeID1, n, base, r.mShape1Face);
		}
		return found;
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
		r.mPenetrationAxis.SetZ(0);
		r.mContactPointOn1.SetZ(0);
		r.mContactPointOn2.SetZ(0);
		if (ground && (!outline.mend(r) || r.mPenetrationDepth < -reach)) return;
		if (r.mPenetrationAxis.IsNearZero(1e-16f)) {
			Vec3 way(outline.b.GetCenterOfMassPosition() - outline.a.GetCenterOfMassPosition());
			way.SetZ(0);
			r.mPenetrationAxis = way.NormalizedOr(Vec3::sAxisY());
		}
		if (Side one = cut(r.mShape1Face); one.any && r.mShape2Face.size() > 2) {
			r.mShape1Face.clear();
			r.mShape1Face.push_back(one.from);
			r.mShape1Face.push_back(one.to);
		}
		next.AddHit(r);
		UpdateEarlyOutFraction(next.GetEarlyOutFraction());
	}
};
